import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CaptioningSource, CaptioningStatus, Prisma, ProcessType, TrackStatus, type Captioning, type Track } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../../database/prisma.service";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { ProblemError } from "../../shared/http/problem.error";
import CursorUtils from "../../shared/utils/cursor.utils";
import { EventOutbox } from "../events/event-outbox";
import { ProcessQueueService } from "../queue/process-queue.service";
import CaptionChoice from "../tracks/caption-choice";
import { ACTIVE_STATUSES, CaptioningLedger } from "./captioning-ledger";
import CaptioningViews from "./captioning.views";
import { ManualCaptionAnswers } from "./manual-caption-answers";
import type { CaptionFileOrder, CaptioningBody, CaptioningListQuery, CaptioningView, FileAvailable, NewCaptioning, Requester, Submission } from "../../types/captionings/captionings.types";
import type { PageSlice } from "../../types/http/hal.types";

/** The requester of every order that arrives through the bus. */
export const ORDER_REQUESTER: Requester = { subject: "order", source: CaptioningSource.order, seesAll: true };

/** The requester of every captioning started by a new file. */
export const FILE_REQUESTER: Requester = { subject: "file-manager", source: CaptioningSource.event, seesAll: true };

/** How a priority becomes a priority of the queue: lower is claimed first. */
export const QUEUE_PRIORITY: Readonly<Record<string, number>> = { high: 50, normal: 100, low: 150 };

/**
 * Starts, cancels and reads captionings. A captioning starts from the API,
 * from the order `caption_file`, or on its own when the file manager says a
 * new medium is available and `AUTO_CAPTION` is on. A repeated `request.uuid`
 * creates no new work; a file never has two captionings at once.
 *
 * A file whose automatic captions this service already stored is captioned
 * again, and the new automatic captions replace the old ones, when
 * `EXISTING_AUTO_CAPTIONS=replace`. With `keep` it is captioned again only
 * when the request says `force`: the API answers `409 auto_captions_exist`,
 * the order ends in `captioning_failed` with that code, and a new medium
 * announced again is left alone. A caption put there by a person is never
 * replaced, whatever the setting.
 */
@Injectable()
export class CaptioningsService {
    private readonly autoCaption: boolean;

    private readonly mediaTypes: readonly string[];

    private readonly defaultTargets: readonly string[];

    private readonly maxTargets: number;

    private readonly keepExisting: boolean;

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
        private readonly ledger: CaptioningLedger,
        private readonly outbox: EventOutbox,
        private readonly queue: ProcessQueueService,
        private readonly manualCaptions: ManualCaptionAnswers,
    ) {
        this.autoCaption = config.getOrThrow<boolean>("AUTO_CAPTION");
        this.mediaTypes = config.getOrThrow<string[]>("CAPTION_MEDIA_TYPES");
        this.defaultTargets = config.getOrThrow<string[]>("DEFAULT_TARGET_LANGUAGES").map((language) => language.toLowerCase());
        this.maxTargets = config.getOrThrow<number>("MAX_TARGETS");
        this.keepExisting = config.getOrThrow<string>("EXISTING_AUTO_CAPTIONS") === "keep";
    }

    /**
     * Asks for the captioning of a file through the API.
     *
     * @param requester - Who asks.
     * @param body - The request.
     * @returns The captioning and whether it is new.
     */
    public async submit(requester: Requester, body: CaptioningBody): Promise<Submission> {
        const targets = body.target_languages ?? this.defaultTargets;

        if (targets.length > this.maxTargets) throw ProblemError.unprocessable("too_many_languages", `At most ${this.maxTargets} target languages.`);

        const repeated = body.request.uuid ? await this.prisma.captioning.findUnique({ where: { uuid: body.request.uuid } }) : null;

        if (!repeated && await this.inProgress(body.file.uuid)) throw ProblemError.conflict("captioning_in_progress", "The file already has a captioning in progress; cancel it or wait for it to end.");
        if (!repeated && !body.force && await this.keeps(body.file.uuid)) {
            throw ProblemError.conflict("auto_captions_exist", "The file already has automatic captions and EXISTING_AUTO_CAPTIONS is keep; send force: true to replace them.");
        }

        return await this.create(requester, {
            uuid: body.request.uuid ?? randomUUID(),
            ...(body.request.reference ? { reference: body.request.reference } : {}),
            priority: body.request.priority,
            fileUuid: body.file.uuid,
            ...(body.source_language ? { sourceLanguage: body.source_language } : {}),
            targets,
        });
    }

    /**
     * Takes the order `caption_file`.
     *
     * @param order - The order.
     * @returns The captioning and whether it is new.
     */
    public async submitOrder(order: CaptionFileOrder): Promise<Submission> {
        const targets = order.target_languages ?? this.defaultTargets;
        const refusal = await this.prisma.captioning.findUnique({ where: { uuid: order.request.uuid } }) ? null : await this.refusalOf(order, targets.length);
        const submission = await this.create(ORDER_REQUESTER, {
            uuid: order.request.uuid,
            ...(order.request.reference ? { reference: order.request.reference } : {}),
            priority: order.request.priority,
            fileUuid: order.file.uuid,
            ...(order.source_language ? { sourceLanguage: order.source_language } : {}),
            targets: targets.slice(0, this.maxTargets),
        });

        if (refusal && submission.created) await this.ledger.fail(order.request.uuid, { ...refusal, retryable: false });

        return submission;
    }

    /**
     * Why an order may not start, when it may not: too many languages, a
     * captioning of the file already in progress, or automatic captions kept.
     * The captioning is then created and failed at once, so that the requester
     * hears it in `captioning_failed`.
     *
     * @param order - The order.
     * @param targets - How many target languages it asks for.
     * @returns The reason, or `null`.
     */
    private async refusalOf(order: CaptionFileOrder, targets: number): Promise<{ reason_code: string; message: string } | null> {
        if (targets > this.maxTargets) return { reason_code: "too_many_languages", message: `At most ${this.maxTargets} target languages.` };
        if (await this.inProgress(order.file.uuid)) return { reason_code: "captioning_in_progress", message: "The file already has a captioning in progress." };
        if (!order.force && await this.keeps(order.file.uuid)) return { reason_code: "auto_captions_exist", message: "The file already has automatic captions and EXISTING_AUTO_CAPTIONS is keep; send force: true to replace them." };

        return null;
    }

    /**
     * Whether a file has a captioning in progress: a file never has two at once.
     *
     * @param fileUuid - The file.
     * @returns Whether it has.
     */
    private async inProgress(fileUuid: string): Promise<boolean> {
        return await this.prisma.captioning.count({ where: { fileUuid, status: { in: [...ACTIVE_STATUSES] } } }) > 0;
    }

    /**
     * Whether a new captioning of a file must be refused because its automatic
     * captions are kept: `EXISTING_AUTO_CAPTIONS=keep` and this service has
     * stored automatic captions of the file before.
     *
     * @param fileUuid - The file.
     * @returns Whether to refuse it.
     */
    private async keeps(fileUuid: string): Promise<boolean> {
        if (!this.keepExisting) return false;

        return await this.prisma.track.count({ where: { status: TrackStatus.STORED, captioning: { fileUuid } } }) > 0;
    }

    /**
     * Takes `file_available`: starts a captioning when `AUTO_CAPTION` is on, the
     * media type is one of `CAPTION_MEDIA_TYPES`, a rendition has audio and the
     * file has no captioning in progress. Otherwise does nothing. When the
     * event lists the attachments of the file and none is a caption written by
     * a person, that is kept, so that the file manager is not asked later.
     *
     * @param event - The event.
     * @returns The captioning started, or `null`.
     */
    public async fromFileAvailable(event: FileAvailable): Promise<Captioning | null> {
        if (!this.autoCaption || !this.mediaTypes.some((prefix) => event.file.media_type.startsWith(prefix))) return null;

        const rendition = [...event.renditions].filter((one) => one.has_audio).sort((one, other) => CaptioningsService.weight(one) - CaptioningsService.weight(other))[0];

        if (!rendition) return null;

        const active = await this.prisma.captioning.count({ where: { fileUuid: event.file.uuid, status: { in: [...ACTIVE_STATUSES] } } });

        if (active > 0 || await this.keeps(event.file.uuid)) return null;

        const submission = await this.create(FILE_REQUESTER, {
            uuid: randomUUID(),
            priority: "normal",
            fileUuid: event.file.uuid,
            targets: this.defaultTargets.slice(0, this.maxTargets),
            library: event.file.library,
            fileName: event.file.name,
            rendition: rendition.key,
        });

        if (submission.created && event.attachments && !CaptionChoice.hasManual(event.attachments)) {
            await this.manualCaptions.keep(submission.captioning.uuid, { found: false, reason: "none" });
        }

        return submission.captioning;
    }

    /**
     * Takes `file_deleted`: cancels every captioning of the file in progress.
     *
     * @param fileUuid - The file.
     * @returns How many were canceled.
     */
    public async fromFileDeleted(fileUuid: string): Promise<number> {
        const active = await this.prisma.captioning.findMany({ where: { fileUuid, status: { in: [...ACTIVE_STATUSES] } }, select: { uuid: true } });
        let canceled = 0;

        for (const one of active) if (await this.ledger.cancel(one.uuid, "file_deleted")) canceled += 1;

        return canceled;
    }

    /**
     * Cancels a captioning through the API.
     *
     * @param requester - Who asks.
     * @param uuid - The captioning.
     * @returns The captioning after the cancellation.
     */
    public async cancel(requester: Requester, uuid: string): Promise<CaptioningView> {
        await this.visible(requester, uuid);
        await this.ledger.cancel(uuid);

        return await this.get(requester, uuid);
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
            const existing = await activeClient().captioning.findUnique({ where: { uuid } });

            if (existing) {
                await this.ledger.cancel(uuid);

                return;
            }

            const created = await activeClient().captioning.createManyAndReturn({
                data: [{
                    uuid,
                    source: CaptioningSource.order,
                    owner: ORDER_REQUESTER.subject,
                    fileUuid: "00000000-0000-0000-0000-000000000000",
                    targets: [],
                    status: CaptioningStatus.CANCELED,
                    finishedAt: new Date(),
                    history: [CaptioningsService.step("canceled", "canceled before it arrived")] as Prisma.InputJsonValue,
                }],
                skipDuplicates: true,
            });

            if (created.length === 0) await this.ledger.cancel(uuid);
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
     * number or, with a cursor, the page after the one the cursor ends.
     *
     * @param requester - Who asks.
     * @param query - Filters and page.
     * @returns One page, the size of the whole list and, by cursor, the cursor of the next page.
     * @throws ProblemError 400 when both `page` and `cursor` are given, or the cursor is not one of this service.
     */
    public async list(requester: Requester, query: CaptioningListQuery): Promise<PageSlice<CaptioningView>> {
        if (query.page !== undefined && query.cursor !== undefined) throw ProblemError.invalid("Send page or cursor, not both.");

        const where: Prisma.CaptioningWhereInput = {
            ...(requester.seesAll ? {} : { owner: requester.subject }),
            ...(query.status ? { status: query.status.toUpperCase() as CaptioningStatus } : {}),
            ...(query.reference !== undefined ? { reference: query.reference } : {}),
            ...(query.file_uuid ? { fileUuid: query.file_uuid } : {}),
        };
        const after = query.cursor ? CursorUtils.decode(query.cursor, ["created_at", "uuid"]) : null;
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
     * A step of the history, stamped now.
     *
     * @param status - The status reached.
     * @param reason - Why, when it matters.
     * @returns The step.
     */
    public static step(status: string, reason?: string): Record<string, string> {
        return { status, at: new Date().toISOString(), ...(reason ? { reason } : {}) };
    }

    private static weight(rendition: FileAvailable["renditions"][number]): number {
        return (rendition.kind === "audio" ? 0 : 1) * 1e15 + (rendition.size_bytes ?? 1e14);
    }

    private async create(requester: Requester, data: NewCaptioning): Promise<Submission> {
        try {
            return await runTransaction(async () => {
                const existing = await activeClient().captioning.findUnique({ where: { uuid: data.uuid } });

                if (existing) return this.repeated(requester, existing);

                const captioning = await activeClient().captioning.create({
                    data: {
                        uuid: data.uuid,
                        reference: data.reference ?? null,
                        priority: data.priority,
                        source: requester.source,
                        owner: requester.subject,
                        fileUuid: data.fileUuid,
                        libraryProvider: data.library?.provider ?? null,
                        libraryExternalId: data.library?.external_id ?? null,
                        fileName: data.fileName ?? null,
                        rendition: data.rendition ?? null,
                        sourceLanguage: data.sourceLanguage ?? null,
                        targets: [...data.targets] as Prisma.InputJsonValue,
                        status: CaptioningStatus.WAITING,
                        history: [CaptioningsService.step("waiting")] as Prisma.InputJsonValue,
                    },
                });

                await this.queue.enqueue(ProcessType.CAPTIONING_START, { captioningUuid: data.uuid }, { priority: QUEUE_PRIORITY[data.priority] });
                await this.outbox.record([{ name: "captioning_started", body: { captioning: CaptioningLedger.referenceOf(captioning), file: { uuid: data.fileUuid }, targets: [...data.targets] } }]);

                return { captioning, created: true };
            });
        } catch (error) {
            if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;

            return this.repeated(requester, await this.prisma.captioning.findUniqueOrThrow({ where: { uuid: data.uuid } }));
        }
    }

    private repeated(requester: Requester, existing: Captioning): Submission {
        if (!requester.seesAll && existing.owner !== requester.subject) {
            throw ProblemError.conflict("request_uuid_taken", "Another requester already used this request.uuid.");
        }

        return { captioning: existing, created: false };
    }

    private async visible(requester: Requester, uuid: string): Promise<Captioning> {
        const captioning = await this.prisma.captioning.findUnique({ where: { uuid } });

        if (!captioning || (!requester.seesAll && captioning.owner !== requester.subject)) throw ProblemError.notFound("Captioning");

        return captioning;
    }

    private async tracksOf(uuid: string): Promise<Track[]> {
        return await this.prisma.track.findMany({ where: { captioningUuid: uuid }, orderBy: [{ kind: "asc" }, { language: "asc" }] });
    }
}
