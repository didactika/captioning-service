import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CaptioningSource, CaptioningStatus, TrackStatus, type Captioning, type Prisma, type Track } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../../database/prisma.service";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { ProblemError } from "../../shared/http/problem.error";
import CursorUtils from "../../shared/utils/cursor.utils";
import CaptionChoice from "../tracks/caption-choice";
import { AdmissionPolicy } from "./admission-policy";
import { CaptioningCursorSchema, LanguagePathSchema } from "./captioning.schemas";
import { ACTIVE_STATUSES, CaptioningLedger } from "./captioning-ledger";
import CaptioningViews from "./captioning.views";
import Failures from "./failures";
import { FileMirror } from "./file-mirror";
import { ManualCaptionAnswers } from "./manual-caption-answers";
import type { CaptionFileOrder, CaptioningBody, CaptioningListQuery, CaptioningView, FileAvailable, FileEnded, FileNoted, LanguageView, NewCaptioning, Requester, Submission } from "../../types/captionings/captionings.types";
import type { Refusal } from "../../types/captionings/failure.types";
import type { RetranscribeOptions, ReviewDecision } from "../../types/captionings/review.types";
import type { PageSlice } from "../../types/http/hal.types";

/** The requester of every order that arrives through the bus. */
export const ORDER_REQUESTER: Requester = { subject: "order", source: CaptioningSource.order, seesAll: true };

/** Who decides about a review: through the API, on the captioning of any requester. */
const REVIEWER: Requester = { subject: "reviewer", source: CaptioningSource.api, seesAll: true };

/** The requester of every captioning started by a new file. */
export const FILE_REQUESTER: Requester = { subject: "file-manager", source: CaptioningSource.event, seesAll: true };

/**
 * Starts, cancels and reads captionings. A captioning starts from the API,
 * from the order `caption_file`, or on its own when the file manager says a
 * new medium is available and `AUTO_CAPTION` is on. A repeated `request.uuid`
 * creates no new work, not even after the captioning was removed by the
 * retention; a file never has two captionings in progress at once.
 *
 * Whether a request may start is decided by the {@link AdmissionPolicy} in the
 * transaction that creates it: through the API a refusal is an answer (`409`,
 * `422`) and nothing is written; an order refused is written failed at once,
 * with `captioning_failed`, and nothing is queued for it.
 *
 * A file whose automatic captions this service already stored is captioned
 * again, and the new automatic captions replace the old ones, when
 * `EXISTING_AUTO_CAPTIONS=replace`. With `keep` it is captioned again only
 * when the request says `force`. A caption put there by a person is never
 * replaced, whatever the setting.
 */
@Injectable()
export class CaptioningsService {
    private readonly logger = new Logger(CaptioningsService.name);

    private readonly autoCaption: boolean;

    private readonly mediaTypes: readonly string[];

    private readonly defaultTargets: readonly string[];

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
        private readonly ledger: CaptioningLedger,
        private readonly policy: AdmissionPolicy,
        private readonly manualCaptions: ManualCaptionAnswers,
        private readonly files: FileMirror,
    ) {
        this.autoCaption = config.getOrThrow<boolean>("AUTO_CAPTION");
        this.mediaTypes = config.getOrThrow<string[]>("CAPTION_MEDIA_TYPES");
        this.defaultTargets = config.getOrThrow<string[]>("DEFAULT_TARGET_LANGUAGES").map((language) => language.toLowerCase());
    }

    /**
     * Asks for the captioning of a file through the API.
     *
     * The same request sent several times at once is answered by the
     * captioning the first one created: when the file is found busy, the
     * `request.uuid` is looked for again, since the captioning that keeps
     * the file busy may be the one this request asked for, committed by
     * another of its copies after it was first looked for.
     *
     * @param requester - Who asks.
     * @param body - The request.
     * @returns The captioning and whether it is new.
     * @throws ProblemError 409 or 422 when the request may not start.
     */
    public async submit(requester: Requester, body: CaptioningBody): Promise<Submission> {
        const targets = body.target_languages ?? this.defaultTargets;
        const data: NewCaptioning = {
            uuid: body.request.uuid ?? randomUUID(),
            ...(body.request.reference ? { reference: body.request.reference } : {}),
            priority: body.request.priority,
            fileUuid: body.file.uuid,
            ...(body.source_language ? { sourceLanguage: body.source_language } : {}),
            targets,
        };

        try {
            return await runTransaction(async () => {
                const known = await this.known(requester, data.uuid);

                if (known) return known;

                const refusal = await this.policy.refusal(data.fileUuid, targets.length, body.force);
                const meanwhile = refusal?.code === "captioning_in_progress" ? await this.known(requester, data.uuid) : undefined;

                if (meanwhile) return meanwhile;
                if (refusal) throw CaptioningsService.problemOf(refusal);

                return { captioning: await this.ledger.opened(requester, data, null), created: true };
            });
        } catch (error) {
            if (!AdmissionPolicy.isUniqueViolation(error)) throw error;

            const known = await this.known(requester, data.uuid);

            if (known) return known;

            throw CaptioningsService.problemOf(AdmissionPolicy.inProgress());
        }
    }

    /**
     * Takes the order `caption_file`. A refused order leaves a failed
     * captioning, so that the requester hears why in `captioning_failed`. An
     * order delivered again after the retention removed its captioning starts
     * nothing.
     *
     * @param order - The order.
     * @returns The captioning and whether it is new, or `null` when its captioning was removed.
     */
    public async submitOrder(order: CaptionFileOrder): Promise<Submission | null> {
        const targets = order.target_languages ?? this.defaultTargets;
        const data: NewCaptioning = {
            uuid: order.request.uuid,
            ...(order.request.reference ? { reference: order.request.reference } : {}),
            priority: order.request.priority,
            fileUuid: order.file.uuid,
            ...(order.source_language ? { sourceLanguage: order.source_language } : {}),
            targets: targets.slice(0, this.policy.maxTargets),
        };

        try {
            return await runTransaction(async () => {
                const known = await this.known(ORDER_REQUESTER, data.uuid);

                if (known !== undefined) return known;

                const refusal = await this.policy.refusal(data.fileUuid, targets.length, order.force ?? false);

                return { captioning: await this.ledger.opened(ORDER_REQUESTER, data, refusal ? CaptioningsService.failureOf(refusal) : null), created: true };
            });
        } catch (error) {
            if (!AdmissionPolicy.isUniqueViolation(error)) throw error;

            const known = await this.known(ORDER_REQUESTER, data.uuid);

            if (known !== undefined) return known;

            return { captioning: await this.ledger.opened(ORDER_REQUESTER, data, CaptioningsService.failureOf(AdmissionPolicy.inProgress())), created: true };
        }
    }

    /**
     * Takes `file_available`: notes the file available and starts a captioning
     * when `AUTO_CAPTION` is on, the media type is one of `CAPTION_MEDIA_TYPES`,
     * a rendition has audio and the file has no captioning in progress nor
     * automatic captions kept. Otherwise, or when the event is older than
     * what is known of the file (it failed, expired or was deleted since),
     * does nothing more. When the event lists the attachments of the file
     * and none is a caption written by a person, that is kept, so that the file
     * manager is not asked later.
     *
     * @param event - The event.
     * @returns The captioning started, or `null`.
     */
    public async fromFileAvailable(event: FileAvailable): Promise<Captioning | null> {
        if (await this.files.apply({ uuid: event.file.uuid, status: "available", firedAt: new Date(event.fired_at), eventUuid: event.uuid }) === "stale") return null;
        if (!this.autoCaption || !this.mediaTypes.some((prefix) => event.file.media_type.startsWith(prefix))) return null;
        if (!event.renditions.some((one) => one.has_audio)) return null;

        let captioning: Captioning | null;

        try {
            captioning = await runTransaction(async () => {
                if (await this.policy.leavesAlone(event.file.uuid)) return null;

                return await this.ledger.opened(FILE_REQUESTER, {
                    uuid: randomUUID(),
                    priority: "normal",
                    fileUuid: event.file.uuid,
                    targets: this.defaultTargets.slice(0, this.policy.maxTargets),
                    library: event.file.library,
                    fileName: event.file.name,
                }, null);
            });
        } catch (error) {
            if (AdmissionPolicy.isUniqueViolation(error)) return null;

            throw error;
        }

        if (captioning && event.attachments && !CaptionChoice.hasManual(event.attachments)) {
            await this.manualCaptions.keep(captioning.uuid, { found: false, reason: "none" });
        }

        return captioning;
    }

    /**
     * Takes `file_created` or `file_imported`: notes where the file is, so
     * that a captioning of a file whose content has not arrived, or that its
     * provider still prepares, waits for it. A file imported is never
     * captioned on its own: a synchronisation can adopt a whole library at once.
     *
     * @param event - The file and where it is.
     */
    public async fromFileNoted(event: FileNoted): Promise<void> {
        await this.files.apply({ uuid: event.file.uuid, status: event.file.status ?? "pending_upload", firedAt: new Date(event.fired_at), eventUuid: event.uuid });
    }

    /**
     * Takes `file_failed` or `file_expired`: the file will never be
     * available, so every captioning of it in progress fails, with
     * `file_manager_file_failed` or `file_manager_file_expired`. Failed and
     * not canceled: nobody asked to stop, and `captioning_failed` tells the
     * requester why. An event older than what is known of the file changes nothing.
     *
     * @param status - What became of the file.
     * @param event - The event.
     * @returns How many captionings failed.
     */
    public async fromFileEnded(status: "failed" | "expired", event: FileEnded): Promise<number> {
        const reason = event.failure?.reason_code ?? null;

        if (await this.files.apply({ uuid: event.file.uuid, status, failureReason: reason, firedAt: new Date(event.fired_at), eventUuid: event.uuid }) === "stale") return 0;

        return await this.endAll(event.file.uuid, async (uuid) => await this.ledger.fail(uuid, Failures.ofFile(status, reason)));
    }

    /**
     * Takes `file_deleted`: removes the file from the mirror and marks it
     * deleted, a mark that outlives it for `DELETED_RECORD_RETENTION_MS`, and
     * cancels every captioning of the file in progress, whatever the order in
     * which the events of the file arrived.
     *
     * @param event - The event.
     * @returns How many were canceled.
     */
    public async fromFileDeleted(event: FileNoted): Promise<number> {
        await this.files.remove(event.file.uuid, new Date(event.fired_at), event.uuid);

        return await this.endAll(event.file.uuid, async (uuid) => await this.ledger.cancel(uuid, "file_deleted") !== null);
    }

    private async endAll(fileUuid: string, end: (uuid: string) => Promise<boolean>): Promise<number> {
        const active = await activeClient(this.prisma).captioning.findMany({ where: { fileUuid, status: { in: [...ACTIVE_STATUSES] } }, select: { uuid: true } });
        let ended = 0;

        for (const one of active) if (await end(one.uuid)) ended += 1;

        return ended;
    }

    /**
     * Cancels a captioning through the API. Only its own requester may:
     * `captionings:read_all` lets a requester read the captionings of others,
     * not stop them, so one of another requester answers 404 as one that does
     * not exist.
     *
     * @param requester - Who asks.
     * @param uuid - The captioning.
     * @returns The captioning after the cancellation.
     * @throws ProblemError 404 when it does not exist or belongs to another requester.
     */
    public async cancel(requester: Requester, uuid: string): Promise<CaptioningView> {
        await this.visible({ ...requester, seesAll: false }, uuid);
        await this.ledger.cancel(uuid);

        return await this.get(requester, uuid);
    }

    /**
     * Decides about a captioning that waits for a review: `approve` stores its
     * held tracks, `retranscribe` starts it again from the transcription and
     * `reject` fails it with `review_rejected`. A reviewer acts on the
     * captioning of any requester, as `captionings:read_all` reads them.
     *
     * @param uuid - The captioning.
     * @param decision - What to do.
     * @param options - What a retranscription asks for: the transcript mode.
     * @returns The captioning after the decision.
     * @throws ProblemError 404 when it does not exist, 409 `not_in_review` when it does not wait for a review.
     */
    public async review(uuid: string, decision: ReviewDecision, options: RetranscribeOptions = {}): Promise<CaptioningView> {
        await this.visible(REVIEWER, uuid);

        const done = decision === "approve" ? await this.ledger.approved(uuid) : decision === "retranscribe" ? await this.ledger.retranscribed(uuid, options) : await this.ledger.rejected(uuid);

        if (!done) throw ProblemError.conflict("not_in_review", "The captioning does not wait for a review: only one in needs_review may be approved, transcribed again or rejected.");

        return await this.get(REVIEWER, uuid);
    }

    /**
     * Asks again for one failed language of a captioning through the API.
     * Only its own requester may, as for a cancellation.
     *
     * @param requester - Who asks.
     * @param uuid - The captioning.
     * @param language - The language.
     * @returns The captioning after the retry.
     * @throws ProblemError 404 when the captioning or the language does not exist or the captioning belongs to another requester; 409 `language_not_failed`, `language_not_retryable` or `captioning_in_progress` when it may not be retried.
     */
    public async retry(requester: Requester, uuid: string, language: string): Promise<CaptioningView> {
        await this.visible({ ...requester, seesAll: false }, uuid);

        const code = CaptioningsService.languageCode(language);
        let outcome: Awaited<ReturnType<CaptioningLedger["languageRetried"]>>;

        try {
            outcome = await this.ledger.languageRetried(uuid, code);
        } catch (error) {
            if (AdmissionPolicy.isUniqueViolation(error)) outcome = { result: "file_busy" };
            else throw error;
        }

        switch (outcome.result) {
            case "retried":
                return await this.get(requester, uuid);
            case "unknown_language":
                throw ProblemError.notFound("Language");
            case "not_failed":
                throw ProblemError.conflict("language_not_failed", "Only a failed language may be retried; this one is not failed.");
            case "not_retryable":
                throw ProblemError.conflict("language_not_retryable", outcome.message);
            case "file_busy":
                throw ProblemError.conflict("captioning_in_progress", "The file has another captioning in progress: this one cannot be reopened until it ends.");
        }
    }

    /**
     * Reads one language of a captioning: its status, history, failure and attempts.
     *
     * @param requester - Who asks.
     * @param uuid - The captioning.
     * @param language - The language.
     * @returns The language.
     * @throws ProblemError 404 when the captioning is not visible or has no such language.
     */
    public async language(requester: Requester, uuid: string, language: string): Promise<LanguageView> {
        return CaptioningViews.language(await this.trackOf(requester, uuid, language));
    }

    /**
     * Reads the text of one language of a captioning, in WebVTT, while the
     * service keeps it: held for a review, on its way to be stored, or the
     * original of a captioning a retry may still need.
     *
     * @param requester - Who asks.
     * @param uuid - The captioning.
     * @param language - The language.
     * @returns The WebVTT.
     * @throws ProblemError 404 when the captioning is not visible or has no such language, or `content_not_kept` once its text is no longer kept.
     */
    public async content(requester: Requester, uuid: string, language: string): Promise<string> {
        const track = await this.trackOf(requester, uuid, language);

        if (track.content === null) throw new ProblemError(404, "content_not_kept", "The text of this language is no longer kept: it was stored, failed or forgotten once nothing could need it.");

        return track.content;
    }

    /**
     * Takes the order `cancel_captioning`. A cancellation that arrives before its
     * captioning leaves a canceled captioning behind, so that the order, when it
     * arrives, creates no work.
     *
     * @param uuid - The `request.uuid` of the captioning.
     */
    public async cancelOrder(uuid: string): Promise<void> {
        await runTransaction(async () => {
            if (await activeClient(this.prisma).captioningTombstone.findUnique({ where: { uuid } })) return;
            if (!await this.ledger.canceledBeforeArrival(uuid, ORDER_REQUESTER)) await this.ledger.cancel(uuid);
        });
    }

    /**
     * Reads a captioning with its tracks.
     *
     * @param requester - Who asks.
     * @param uuid - The captioning.
     * @returns The captioning.
     */
    public async get(requester: Requester, uuid: string): Promise<CaptioningView> {
        const captioning = await this.visible(requester, uuid);

        return CaptioningViews.captioning(captioning, await this.tracksOf(uuid));
    }

    /**
     * Lists the captionings the requester may see, newest first, one page by
     * number or, with a cursor, the page after the one the cursor ends. A
     * cancellation that arrived before its captioning is not listed.
     *
     * @param requester - Who asks.
     * @param query - Filters and page.
     * @returns One page, the size of the whole list and, by cursor, the cursor of the next page.
     * @throws ProblemError 400 when both `page` and `cursor` are given, or the cursor is not one of this service.
     */
    public async list(requester: Requester, query: CaptioningListQuery): Promise<PageSlice<CaptioningView>> {
        if (query.page !== undefined && query.cursor !== undefined) throw ProblemError.invalid("Send page or cursor, not both.");

        const languageStatus = query.language_status ? query.language_status.toUpperCase() as TrackStatus : undefined;
        const where: Prisma.CaptioningWhereInput = {
            ...(requester.seesAll ? {} : { owner: requester.subject }),
            ...(query.status ? { status: query.status.toUpperCase() as CaptioningStatus } : {}),
            ...(query.file_uuid ? { fileUuid: query.file_uuid } : { fileUuid: { not: CaptioningLedger.NO_FILE } }),
            AND: [
                ...(query.reference !== undefined ? [{ reference: query.reference }] : []),
                ...(query.reference_prefix !== undefined ? [{ reference: { startsWith: CaptioningsService.likeLiteral(query.reference_prefix) } }] : []),
                ...(languageStatus ? [{ tracks: { some: { status: languageStatus, ...(query.language ? { language: query.language } : {}) } } }] : []),
                ...(query.language && !languageStatus ? [{ targets: { array_contains: [query.language] } }] : []),
            ],
        };
        const after = query.cursor ? CursorUtils.decode(query.cursor, CaptioningCursorSchema) : null;
        const page = query.page ?? 1;
        const [total, rows] = await Promise.all([
            this.prisma.captioning.count({ where }),
            this.prisma.captioning.findMany({
                where: after ? { AND: [where, { OR: [{ createdAt: { lt: new Date(after.created_at) } }, { createdAt: new Date(after.created_at), uuid: { lt: after.uuid } }] }] } : where,
                include: { tracks: { orderBy: [{ kind: "asc" }, { language: "asc" }] } },
                orderBy: [{ createdAt: "desc" }, { uuid: "desc" }],
                ...(after ? {} : { skip: (page - 1) * query.limit }),
                take: query.limit + 1,
            }),
        ]);
        const items = rows.slice(0, query.limit);
        const last = items.at(-1);
        const cursorMode = query.cursor !== undefined;

        return {
            data: items.map((row) => CaptioningViews.captioning(row, row.tracks)),
            total,
            page: cursorMode ? 1 : page,
            limit: query.limit,
            cursorMode,
            nextCursor: cursorMode && rows.length > query.limit && last ? CursorUtils.encode({ created_at: last.createdAt.toISOString(), uuid: last.uuid }) : null,
        };
    }

    /**
     * A prefix written so that `LIKE` reads its `%`, `_` and backslash as
     * themselves, which Prisma does not do for `startsWith`.
     *
     * @param prefix - The prefix.
     * @returns The prefix, escaped.
     */
    private static likeLiteral(prefix: string): string {
        return prefix.replace(/[\\%_]/g, (character) => `\\${character}`);
    }

    /**
     * The answer of the API to a refusal.
     *
     * @param refusal - Why the request may not start.
     * @returns The problem: `422` for too many languages, `409` otherwise.
     */
    private static problemOf(refusal: Refusal): ProblemError {
        return refusal.code === "too_many_languages" ? ProblemError.unprocessable(refusal.code, refusal.message) : ProblemError.conflict(refusal.code, refusal.message);
    }

    /**
     * The failure of an order refused: `request_<code>`.
     *
     * @param refusal - Why the order may not start.
     * @returns The failure.
     */
    private static failureOf(refusal: Refusal): ReturnType<typeof Failures.of> {
        return Failures.of("request", refusal.code, refusal.message);
    }

    /**
     * The captioning a `request.uuid` already names, when it does: the
     * captioning itself, or, once the retention removed it, a sign that it
     * existed, so that the same request never starts twice.
     *
     * @param requester - Who asks.
     * @param uuid - The `request.uuid`.
     * @returns The submission that stands, `null` when its captioning was removed, or `undefined` when the uuid is new.
     * @throws ProblemError 409 when, through the API, the captioning belongs to another requester (whatever its scopes) or was removed.
     */
    private async known(requester: Requester, uuid: string): Promise<Submission | null | undefined> {
        const existing = await activeClient(this.prisma).captioning.findUnique({ where: { uuid } });

        if (existing) {
            if (requester.source === CaptioningSource.api && existing.owner !== requester.subject) throw ProblemError.conflict("request_uuid_taken", "Another requester already used this request.uuid.");

            return { captioning: existing, created: false };
        }

        if (!await activeClient(this.prisma).captioningTombstone.findUnique({ where: { uuid } })) return undefined;

        if (requester.source === CaptioningSource.api) throw ProblemError.conflict("request_uuid_taken", "This request.uuid was used by a captioning that ended and was removed.");

        this.logger.warn(`Ignored the request ${uuid} delivered again after its captioning was removed`);

        return null;
    }

    private async visible(requester: Requester, uuid: string): Promise<Captioning> {
        const captioning = await activeClient(this.prisma).captioning.findUnique({ where: { uuid } });

        if (!captioning || (!requester.seesAll && captioning.owner !== requester.subject)) throw ProblemError.notFound("Captioning");

        return captioning;
    }

    private async trackOf(requester: Requester, uuid: string, language: string): Promise<Track> {
        await this.visible(requester, uuid);

        const track = await activeClient(this.prisma).track.findUnique({ where: { captioningUuid_language: { captioningUuid: uuid, language: CaptioningsService.languageCode(language) } } });

        if (!track) throw ProblemError.notFound("Language");

        return track;
    }

    /**
     * A language as the path names it, written as the records keep it.
     *
     * @param language - The language in the path.
     * @returns The code, or a code no record has when it is not one.
     */
    private static languageCode(language: string): string {
        const parsed = LanguagePathSchema.safeParse(language);

        return parsed.success ? parsed.data : "";
    }

    private async tracksOf(uuid: string): Promise<Track[]> {
        return await activeClient(this.prisma).track.findMany({ where: { captioningUuid: uuid }, orderBy: [{ kind: "asc" }, { language: "asc" }] });
    }
}
