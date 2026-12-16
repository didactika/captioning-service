import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CaptioningStatus, Prisma, ProcessType, TrackKind, TrackStatus, type Captioning, type Track } from "@prisma/client";
import { randomUUID } from "node:crypto";
import DatabaseClock from "../../database/database-clock";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { EventOutbox } from "../events/event-outbox";
import { ProcessQueueService } from "../queue/process-queue.service";
import { ACTIVE_STATUSES, FINAL_STATUSES, FINAL_TRACK_STATUSES, OPEN_TRACK_STATUSES, TIMED_STATUSES, TRANSCRIPTION_STATUSES, TRANSLATION_STATUSES, UNENDED_TRACK_STATUSES, WORKING_STATUSES } from "./captioning-statuses";
import Failures from "./failures";
import RequestUuids from "./request-uuids";
import type { EndedTarget, MediaFacts, ReadyText, TranscribedOutcome } from "../../types/captionings/captioning-ledger.types";
import type { NewCaptioning, Requester } from "../../types/captionings/captionings.types";
import type { ReviewEntry } from "../../types/captionings/review.types";
import type { FailureStage } from "../../types/captionings/failure.types";
import type { ReceivedFailure, ReceivedPart } from "../../types/captionings/inbound.types";
import type { WaitingOn } from "../../types/captionings/waiting.types";
import type { CaptioningReferenceBody, FailureBody, ServiceEvent, TrackFailureBody, TrackOutcomeBody } from "../../types/events/event.types";
import type { RemoteCancellationDetails } from "../../types/queue/process-details.types";

/** How many grants one `revoke_read_grant` names at most, as the file manager takes them. */
const REVOKE_MAX_GRANTS = 100;

export { ACTIVE_STATUSES, FINAL_STATUSES, FINAL_TRACK_STATUSES, OPEN_TRACK_STATUSES, TIMED_STATUSES, TRANSCRIPTION_STATUSES, TRANSLATION_STATUSES, UNENDED_TRACK_STATUSES, WORKING_STATUSES } from "./captioning-statuses";

/** How a priority becomes a priority of the queue: lower is claimed first. */
export const QUEUE_PRIORITY: Readonly<Record<string, number>> = { high: 50, normal: 100, low: 150 };

/** The longest a store refused by the file manager for a reason that passes is tried. */
const STORE_MAX_ATTEMPTS = 5;

/**
 * The only place that writes the status of a captioning or of a track, what it
 * waits for and its deadline: one method per thing that happens to a
 * captioning. Every write is conditional on the status it expects, runs in the
 * transaction of the caller and locks the row of the captioning first, so that
 * a status, the events and orders it writes and the jobs it queues are written
 * together or not at all, and an order is never written for a captioning that
 * ended meanwhile.
 *
 * Every move and every sign of progress from another service writes
 * `last_progress_at` and a new `deadline_at`, by the clock of the database, as
 * far away as the timeout of the status (`TIMEOUT_<STATUS>_SECONDS`); a
 * captioning that ends has none. The sweeper of the worker looks for the ones
 * past it ({@link CaptioningLedger.deadlinePassed}).
 *
 * A captioning whose transcription or translations reported something to
 * check holds its tracks instead of storing them: once every text is ready
 * and every other track ended, it waits in `needs_review`, without a deadline
 * and without read grants, with `captioning_review_required`, until a person
 * approves it (the held tracks are stored), sends it back to the transcription
 * or rejects it.
 *
 * A captioning ends with exactly one of `captioning_completed`,
 * `captioning_failed` or `captioning_canceled`. When it fails or is canceled
 * while the other services work on it, they are told by `cancel_transcription`
 * or `cancel_translation` on the bus, or through their API by
 * `REMOTE_CANCELLATION`. Whenever it ends, its read grants are revoked: with
 * `revoke_read_grant` on the bus, in the same transaction, when the file
 * manager is reached by the bus and `FILE_MANAGER_REVOKES_BY_BUS` is on;
 * otherwise through the API of the file manager by `REMOTE_CANCELLATION`, when
 * `FILE_MANAGER_URL` is known. A grant issued after its captioning ended is
 * revoked the same way as soon as it is heard of.
 *
 * Every instant it writes is read from the clock of the database.
 */
@Injectable()
export class CaptioningLedger {
    private readonly ordersOnBus: boolean;

    private readonly revokesGrants: boolean;

    private readonly revokesByBus: boolean;

    private readonly transcriptionNamespace: string;

    private readonly translationNamespace: string;

    private readonly fileManagerNamespace: string;

    private readonly namespace: string;

    private readonly timeouts: Readonly<Partial<Record<CaptioningStatus, number>>>;

    public constructor(
        config: ConfigService,
        private readonly outbox: EventOutbox,
        private readonly queue: ProcessQueueService,
    ) {
        this.ordersOnBus = config.getOrThrow<string>("SERVICES_TRANSPORT") !== "api";
        this.revokesByBus = config.getOrThrow<string>("FILE_MANAGER_TRANSPORT") === "bus" && config.get<boolean>("FILE_MANAGER_REVOKES_BY_BUS") === true;
        this.revokesGrants = this.revokesByBus || Boolean(config.get<string>("FILE_MANAGER_URL"));
        this.transcriptionNamespace = config.getOrThrow<string>("TRANSCRIPTION_EVENT_NAMESPACE");
        this.translationNamespace = config.getOrThrow<string>("TRANSLATION_EVENT_NAMESPACE");
        this.fileManagerNamespace = config.getOrThrow<string>("FILE_MANAGER_EVENT_NAMESPACE");
        this.namespace = config.getOrThrow<string>("EVENT_NAMESPACE");
        this.timeouts = {
            [CaptioningStatus.WAITING]: config.getOrThrow<number>("TIMEOUT_WAITING_SECONDS"),
            [CaptioningStatus.TRANSCRIPTION_REQUESTED]: config.getOrThrow<number>("TIMEOUT_TRANSCRIPTION_REQUESTED_SECONDS"),
            [CaptioningStatus.TRANSCRIBING]: config.getOrThrow<number>("TIMEOUT_TRANSCRIBING_SECONDS"),
            [CaptioningStatus.TRANSCRIBED]: config.getOrThrow<number>("TIMEOUT_TRANSCRIBED_SECONDS"),
            [CaptioningStatus.TRANSLATION_REQUESTED]: config.getOrThrow<number>("TIMEOUT_TRANSLATION_REQUESTED_SECONDS"),
            [CaptioningStatus.TRANSLATING]: config.getOrThrow<number>("TIMEOUT_TRANSLATING_SECONDS"),
            [CaptioningStatus.PUBLISHING]: config.getOrThrow<number>("TIMEOUT_PUBLISHING_SECONDS"),
        };
    }

    /**
     * What a message says of a captioning.
     *
     * @param captioning - The captioning.
     * @returns Its `uuid` and, when it has one, its `reference`.
     */
    public static referenceOf(captioning: Pick<Captioning, "uuid" | "reference">): CaptioningReferenceBody {
        return { uuid: captioning.uuid, ...(captioning.reference ? { reference: captioning.reference } : {}) };
    }

    /**
     * A step of the history.
     *
     * @param status - The status reached.
     * @param at - When, by the clock of the database.
     * @param reason - Why, when it matters.
     * @returns The step.
     */
    public static step(status: string, at: Date, reason?: string): Record<string, string> {
        return { status, at: at.toISOString(), ...(reason ? { reason } : {}) };
    }

    /**
     * A new captioning was accepted: it waits, its start is queued and
     * `captioning_started` is written. When it was refused, it is written
     * failed at once instead, with `captioning_failed`, and nothing is queued.
     * Throws the unique violation of the database when the uuid or a
     * captioning of the file in progress already exists.
     *
     * @param requester - Who asked.
     * @param data - The captioning.
     * @param refusal - Why it may not start, or `null`.
     * @returns The captioning.
     */
    public async opened(requester: Requester, data: NewCaptioning, refusal: FailureBody | null): Promise<Captioning> {
        return await runTransaction(async () => {
            const now = await DatabaseClock.now();
            const base = {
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
            };

            if (refusal) {
                const failed = await activeClient().captioning.create({
                    data: { ...base, status: CaptioningStatus.FAILED, failure: refusal as unknown as Prisma.InputJsonValue, finishedAt: now, history: [CaptioningLedger.step("failed", now, refusal.reason_code)] as Prisma.InputJsonValue },
                });

                await this.outbox.record([{ name: "captioning_failed", body: { captioning: CaptioningLedger.referenceOf(failed), file: { uuid: failed.fileUuid }, failure: refusal } }]);

                return failed;
            }

            await activeClient().captioning.create({ data: { ...base, status: CaptioningStatus.WAITING, waitingOn: "captioning.job", history: [CaptioningLedger.step("waiting", now)] as Prisma.InputJsonValue } });
            await this.touch(data.uuid);

            const captioning = await this.refreshed(data.uuid);

            await this.queue.enqueue(ProcessType.CAPTIONING_START, { captioningUuid: data.uuid }, { priority: QUEUE_PRIORITY[data.priority] });
            await this.outbox.record([{ name: "captioning_started", body: { captioning: CaptioningLedger.referenceOf(captioning), file: { uuid: data.fileUuid }, targets: [...data.targets] } }]);

            return captioning;
        });
    }

    /**
     * A cancellation arrived before its captioning: a canceled captioning is
     * left behind, so that the order, when it arrives, starts nothing. It is
     * not shown in lists.
     *
     * @param uuid - The `request.uuid` of the captioning.
     * @param requester - Who canceled.
     * @returns Whether it was left now; `false` when the captioning already existed.
     */
    public async canceledBeforeArrival(uuid: string, requester: Requester): Promise<boolean> {
        const now = await DatabaseClock.now();
        const created = await activeClient().captioning.createManyAndReturn({
            data: [{
                uuid,
                source: requester.source,
                owner: requester.subject,
                fileUuid: CaptioningLedger.NO_FILE,
                targets: [],
                status: CaptioningStatus.CANCELED,
                finishedAt: now,
                history: [CaptioningLedger.step("canceled", now, "canceled before it arrived")] as Prisma.InputJsonValue,
            }],
            skipDuplicates: true,
        });

        return created.length > 0;
    }

    /** The file of a captioning canceled before it arrived, which is none. */
    public static readonly NO_FILE = "00000000-0000-0000-0000-000000000000";

    /**
     * The start of a captioning asks the file manager for a read grant by the
     * bus, or the transcription service asked for the medium and the grant is
     * asked to hand it over.
     *
     * @param uuid - The captioning.
     * @param send - Writes the order, in the same transaction.
     * @returns Whether the captioning was still there to ask for it.
     */
    public async grantAsked(uuid: string, send: () => Promise<void>): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [CaptioningStatus.WAITING, ...TRANSCRIPTION_STATUSES]);

            if (!captioning) return false;

            await this.touch(uuid, captioning.status === CaptioningStatus.WAITING ? "file_manager.read_grant" : "transcription.media");
            await send();

            return true;
        });
    }

    /**
     * The start of a captioning found its file not available yet (its content
     * has not arrived, or its provider still prepares it): the captioning
     * waits for it. Only a change of what it waits for counts as progress, so
     * that asking again and again does not push its deadline away.
     *
     * @param uuid - The captioning, waiting.
     * @returns Whether it still waited.
     */
    public async fileAwaited(uuid: string): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [CaptioningStatus.WAITING]);

            if (!captioning) return false;
            if (captioning.waitingOn !== "file_manager.file") await this.touch(uuid, "file_manager.file");

            return true;
        });
    }

    /**
     * The file manager issued a read grant: its uuid is kept, never its
     * address, to revoke it when the captioning ends, and the job that uses it
     * is queued. A grant that arrives once the captioning ended is revoked at once.
     *
     * @param uuid - The captioning.
     * @param grantUuid - The grant.
     * @param enqueue - Queues the job that uses it, in the same transaction.
     * @returns Whether the captioning was waiting for it.
     */
    public async grantIssued(uuid: string, grantUuid: string | null, enqueue: (captioning: Captioning) => Promise<void>): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [CaptioningStatus.WAITING, ...TRANSCRIPTION_STATUSES]);

            if (!captioning) {
                if (grantUuid) await this.revokeLate(uuid, grantUuid);

                return false;
            }

            if (grantUuid) await this.keepGrant(captioning, grantUuid);

            await this.touch(uuid, captioning.status === CaptioningStatus.WAITING ? "captioning.job" : "transcription.media");
            await enqueue(captioning);

            return true;
        });
    }

    /**
     * A grant was issued through the API of the file manager: its uuid is kept
     * to revoke it later, or, when the captioning ended while it was asked
     * for, it is revoked at once.
     *
     * @param uuid - The captioning.
     * @param grantUuid - The grant.
     * @returns Whether the captioning had not ended.
     */
    public async grantKept(uuid: string, grantUuid: string): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, ACTIVE_STATUSES);

            if (!captioning) {
                await this.revokeLate(uuid, grantUuid);

                return false;
            }

            await this.keepGrant(captioning, grantUuid);

            return true;
        });
    }

    /**
     * The file manager refused a read grant for a reason that passes: it is
     * asked again later, and the renewal is counted.
     *
     * @param uuid - The captioning.
     * @param enqueue - Queues the job that asks again, in the same transaction.
     * @returns Whether the captioning was waiting for it.
     */
    public async grantRenewed(uuid: string, enqueue: (captioning: Captioning) => Promise<void>): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [CaptioningStatus.WAITING, ...TRANSCRIPTION_STATUSES]);

            if (!captioning) return false;

            await activeClient().captioning.update({ where: { uuid }, data: { grantRenewals: { increment: 1 } } });
            await this.touch(uuid, "captioning.job");
            await enqueue(captioning);

            return true;
        });
    }

    /**
     * The file manager is asked, by the bus, for the caption a person wrote in the language of the speech.
     *
     * @param uuid - The captioning.
     * @param send - Writes the order, in the same transaction.
     * @returns Whether the captioning was still there to ask for it.
     */
    public async manualCaptionAsked(uuid: string, send: () => Promise<void>): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [CaptioningStatus.WAITING, ...TRANSCRIPTION_STATUSES, CaptioningStatus.TRANSCRIBED]);

            if (!captioning) return false;

            await activeClient().captioning.update({ where: { uuid }, data: { manualCaptionAskedAt: await DatabaseClock.now() } });
            await this.touch(uuid, "file_manager.attachment");
            await send();

            return true;
        });
    }

    /**
     * The file manager answered about the caption a person wrote: the job that
     * waits for it goes on, now rather than at its next look.
     *
     * @param uuid - The captioning.
     * @returns Whether the captioning was waiting for it.
     */
    public async manualCaptionAnswered(uuid: string): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [CaptioningStatus.WAITING, ...TRANSCRIPTION_STATUSES, CaptioningStatus.TRANSCRIBED]);

            if (!captioning?.manualCaptionAskedAt) return false;

            await this.touch(uuid, captioning.status === CaptioningStatus.WAITING || captioning.status === CaptioningStatus.TRANSCRIBED ? "captioning.job" : undefined);
            await this.queue.wake(ProcessType.CAPTIONING_START, { captioningUuid: uuid });
            await this.queue.wake(ProcessType.TRANSCRIPT_READY, { captioningUuid: uuid });

            return true;
        });
    }

    /**
     * An answer arrived too late to be used (the caption a person wrote, once
     * the captioning had gone on without it): it is noted in the history, so
     * that it is not lost without a trace.
     *
     * @param uuid - The captioning.
     * @param reason - What arrived and why it was not used.
     */
    public async answerIgnored(uuid: string, reason: string): Promise<void> {
        await runTransaction(async () => {
            const captioning = await this.locked(uuid, [...ACTIVE_STATUSES, ...FINAL_STATUSES]);

            if (captioning) await this.noted(uuid, captioning.status, reason);
        });
    }

    /**
     * A job of this service is queued for a captioning that is still in one of the statuses given.
     *
     * @param uuid - The captioning.
     * @param statuses - The statuses it may be in.
     * @param enqueue - Queues the job, in the same transaction.
     * @returns Whether the captioning was in one of them.
     */
    public async jobQueued(uuid: string, statuses: readonly CaptioningStatus[], enqueue: (captioning: Captioning) => Promise<void>): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, statuses);

            if (!captioning) return false;

            await this.touch(uuid, "captioning.job");
            await enqueue(captioning);

            return true;
        });
    }

    /**
     * The `request.uuid` of the transcription of a captioning about to be sent,
     * written before it is sent, so that a cancellation while it is on its way
     * knows what to cancel and a job that runs again sends the same one.
     *
     * @param uuid - The captioning, waiting.
     * @returns The `request.uuid`, or `null` when the captioning no longer waits.
     */
    public async transcriptionDispatching(uuid: string): Promise<string | null> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [CaptioningStatus.WAITING]);

            if (!captioning) return null;

            const transcriptionUuid = RequestUuids.of(uuid, "transcription", captioning.grantRenewals, captioning.retranscriptions);

            if (captioning.transcriptionUuid !== transcriptionUuid) await activeClient().captioning.update({ where: { uuid }, data: { transcriptionUuid } });

            return transcriptionUuid;
        });
    }

    /**
     * The transcription was asked for: the captioning moves to `transcription_requested` and waits for its turn.
     *
     * @param uuid - The captioning.
     * @param media - What is known of the file and its medium.
     * @param record - Writes the order and queues its poll, in the same transaction.
     * @returns The captioning, or `null` when it no longer waited.
     */
    public async transcriptionRequested(uuid: string, media: MediaFacts, record: (captioning: Captioning) => Promise<void>): Promise<Captioning | null> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [CaptioningStatus.WAITING]);

            if (!captioning) return null;

            const transcriptionUuid = RequestUuids.of(uuid, "transcription", captioning.grantRenewals, captioning.retranscriptions);
            const moved = await this.transition(uuid, [CaptioningStatus.WAITING], CaptioningStatus.TRANSCRIPTION_REQUESTED, "transcription.queue", undefined, {
                transcriptionUuid,
                ...CaptioningLedger.facts(media),
                startedAt: captioning.startedAt ?? await DatabaseClock.now(),
            });

            if (moved) await record(moved);

            return moved;
        });
    }

    /**
     * Work was sent through the API of another service for a captioning that ended
     * while the call was on its way: the other service is told to drop it.
     *
     * @param uuid - The captioning.
     * @param requests - The `request.uuid` sent.
     */
    public async dispatchAbandoned(uuid: string, requests: { transcriptionUuid?: string; translationUuid?: string }): Promise<void> {
        if (this.ordersOnBus) return;

        const details: RemoteCancellationDetails = { captioningUuid: uuid, ...requests };

        await this.queue.enqueue(ProcessType.REMOTE_CANCELLATION, details);
    }

    /**
     * The transcription service reached the turn of a captioning ordered
     * without the address of its medium and asked for it.
     *
     * @param transcriptionUuid - The `request.uuid` of the transcription.
     * @param enqueue - Queues the provision of the medium, in the same transaction.
     * @returns Whether a captioning was waiting for it.
     */
    public async mediaRequested(transcriptionUuid: string, enqueue: (captioning: Captioning) => Promise<void>): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.lockedBy("transcription_uuid", transcriptionUuid, TRANSCRIPTION_STATUSES);

            if (!captioning) return false;

            await this.touch(captioning.uuid, "transcription.media");
            await enqueue(captioning);

            return true;
        });
    }

    /**
     * The medium was handed over to the transcription service with `provide_media`.
     *
     * @param uuid - The captioning.
     * @param media - What is known of the file and its medium.
     * @param send - Writes the order for the `request.uuid` of the transcription, in the same transaction.
     * @returns Whether the transcription still waited for it.
     */
    public async mediaProvided(uuid: string, media: MediaFacts, send: (transcriptionUuid: string) => Promise<void>): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, TRANSCRIPTION_STATUSES);

            if (!captioning?.transcriptionUuid) return false;

            const facts = CaptioningLedger.facts(media);

            if (Object.keys(facts).length > 0) await activeClient().captioning.update({ where: { uuid }, data: facts });

            await this.touch(uuid, captioning.status === CaptioningStatus.TRANSCRIPTION_REQUESTED ? "transcription.queue" : "none");
            await send(captioning.transcriptionUuid);

            return true;
        });
    }

    /**
     * The transcription service started the transcription, as its event or its API tells.
     *
     * @param transcriptionUuid - The `request.uuid` of the transcription.
     * @returns Whether the captioning moved.
     */
    public async transcriptionStarted(transcriptionUuid: string): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.lockedBy("transcription_uuid", transcriptionUuid, [CaptioningStatus.TRANSCRIPTION_REQUESTED]);

            return captioning ? await this.transition(captioning.uuid, [CaptioningStatus.TRANSCRIPTION_REQUESTED], CaptioningStatus.TRANSCRIBING, "none") !== null : false;
        });
    }

    /**
     * The main language of the speech was found. Of several for one
     * transcription the newest by `fired_at` counts, whatever the order they
     * arrive in; the row is locked, so two never both pass the comparison.
     *
     * @param transcriptionUuid - The `request.uuid` of the transcription.
     * @param language - The language.
     * @param firedAt - When the transcription service found it.
     */
    public async languageDetected(transcriptionUuid: string, language: string, firedAt: Date): Promise<void> {
        await runTransaction(async () => {
            const captioning = await this.lockedBy("transcription_uuid", transcriptionUuid, TRANSCRIPTION_STATUSES);

            if (!captioning) return;

            if (captioning.languageDetectedAt === null || captioning.languageDetectedAt < firedAt) {
                await activeClient().captioning.update({ where: { uuid: captioning.uuid }, data: { language, languageDetectedAt: firedAt } });
            }

            await this.touch(captioning.uuid);
        });
    }

    /**
     * A part of the result of the transcription arrived. The row of the
     * captioning is locked before the part is kept and the parts are counted,
     * so that parts delivered at once never each see one missing; the last
     * one moves the captioning to `transcribed` and queues `TRANSCRIPT_READY`.
     *
     * @param transcriptionUuid - The `request.uuid` of the transcription.
     * @param part - The part.
     * @returns Whether a captioning was waiting for it.
     */
    public async transcriptionPart(transcriptionUuid: string, part: ReceivedPart): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.lockedBy("transcription_uuid", transcriptionUuid, TRANSCRIPTION_STATUSES);

            if (!captioning) return false;

            await this.keepPart(captioning.uuid, "transcription", part);
            await this.touch(captioning.uuid);
            await this.transcriptionPartsCounted(captioning);

            return true;
        });
    }

    /**
     * The parts of a result were counted again, by the sweeper, for a captioning
     * whose parts are all there and whose status did not move.
     *
     * @param uuid - The captioning.
     * @param origin - `transcription`, or `translation:<language>`.
     * @returns Whether it moved now.
     */
    public async partsReconciled(uuid: string, origin: string): Promise<boolean> {
        return await runTransaction(async () => {
            if (origin === "transcription") {
                const captioning = await this.locked(uuid, TRANSCRIPTION_STATUSES);

                return captioning ? await this.transcriptionPartsCounted(captioning) : false;
            }

            const captioning = await this.locked(uuid, TRANSLATION_STATUSES);
            const language = origin.slice("translation:".length);

            return captioning ? await this.translationPartsCounted(captioning, language) : false;
        });
    }

    /**
     * The transcription failed for a reason a new read grant can mend (its
     * address no longer gives access): the captioning waits again and starts
     * over with a new grant and a new transcription.
     *
     * @param transcriptionUuid - The `request.uuid` of the transcription.
     * @param renewals - How many renewals are allowed.
     * @returns Whether it starts over; `false` when it was not waiting for it or has no renewal left.
     */
    public async transcriptionRenewed(transcriptionUuid: string, renewals: number): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.lockedBy("transcription_uuid", transcriptionUuid, TRANSCRIPTION_STATUSES);

            if (!captioning || captioning.grantRenewals >= renewals) return false;

            const renewed = await this.transition(captioning.uuid, TRANSCRIPTION_STATUSES, CaptioningStatus.WAITING, "captioning.job", "media_access_denied", { transcriptionUuid: null, grantRenewals: { increment: 1 } });

            if (renewed) await this.queue.enqueue(ProcessType.CAPTIONING_START, { captioningUuid: captioning.uuid }, { priority: QUEUE_PRIORITY[captioning.priority] });

            return renewed !== null;
        });
    }

    /**
     * The transcription failed, or was canceled without this service asking: the captioning fails.
     *
     * @param transcriptionUuid - The `request.uuid` of the transcription.
     * @param failure - Why.
     * @returns Whether a captioning was waiting for it.
     */
    public async transcriptionFailed(transcriptionUuid: string, failure: FailureBody): Promise<boolean> {
        const captioning = await activeClient().captioning.findFirst({ where: { transcriptionUuid, status: { in: [...TRANSCRIPTION_STATUSES] } }, select: { uuid: true } });

        return captioning ? await this.fail(captioning.uuid, failure) : false;
    }

    /**
     * The text of the speech is known: the original track is written, and the
     * captioning moves to `translation_requested` with the order of the
     * translation, or to `publishing` when there is nothing to translate. A
     * caption written by a person ends the original track `kept` at once.
     * When the transcription reported something to check, it is kept and the
     * original track is held instead of queued for its store.
     *
     * @param uuid - The captioning.
     * @param outcome - The text and what to do with it.
     * @param record - Writes the order of the translation and queues its poll, in the same transaction; called only when there are targets.
     * @returns The captioning, or `null` when it was no longer in the status it was read in.
     */
    public async transcribed(uuid: string, outcome: TranscribedOutcome, record: (captioning: Captioning) => Promise<void>): Promise<Captioning | null> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [outcome.from]);

            if (!captioning) return null;

            const translating = outcome.targets.length > 0;
            const held = outcome.review.length > 0;
            const moved = await this.transition(uuid, [outcome.from], translating ? CaptioningStatus.TRANSLATION_REQUESTED : CaptioningStatus.PUBLISHING, translating ? "translation.queue" : "captioning.job", outcome.reason, {
                language: outcome.language,
                ...(translating ? { translationUuid: RequestUuids.of(uuid, "translation", 0, captioning.retranscriptions) } : {}),
                ...(held ? { review: CaptioningLedger.sorted(outcome.review) as unknown as Prisma.InputJsonValue } : {}),
                ...(outcome.from === CaptioningStatus.WAITING ? { startedAt: captioning.startedAt ?? await DatabaseClock.now() } : {}),
            });

            if (!moved) return null;

            await activeClient().track.createMany({
                data: [
                    outcome.original
                        ? { captioningUuid: uuid, language: outcome.language, kind: TrackKind.original, status: held ? TrackStatus.HELD : TrackStatus.READY, content: outcome.original.content, sha256: outcome.original.sha256, model: outcome.original.model }
                        : { captioningUuid: uuid, language: outcome.language, kind: TrackKind.original, status: TrackStatus.READY },
                    ...outcome.targets.map((target) => ({ captioningUuid: uuid, language: target, kind: TrackKind.translated, status: TrackStatus.PENDING })),
                ],
                skipDuplicates: true,
            });
            await activeClient().resultPart.deleteMany({ where: { captioningUuid: uuid, origin: "transcription" } });

            if (translating) await record(moved);

            if (outcome.captionKey) await this.trackPublished(uuid, outcome.language, outcome.captionKey, true);
            else if (!held) await this.queue.enqueue(ProcessType.TRACK_PUBLICATION, { captioningUuid: uuid, language: outcome.language }, { priority: QUEUE_PRIORITY[captioning.priority] });

            await this.settle(uuid);

            return moved;
        });
    }

    /**
     * The `request.uuid` of the translation of a captioning about to be sent,
     * written before it is sent, like {@link CaptioningLedger.transcriptionDispatching}.
     *
     * @param uuid - The captioning.
     * @param from - The status it was read in.
     * @returns The `request.uuid`, or `null` when it is no longer in that status.
     */
    public async translationDispatching(uuid: string, from: CaptioningStatus): Promise<string | null> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [from]);

            if (!captioning) return null;

            const translationUuid = RequestUuids.of(uuid, "translation", 0, captioning.retranscriptions);

            if (captioning.translationUuid !== translationUuid) await activeClient().captioning.update({ where: { uuid }, data: { translationUuid } });

            return translationUuid;
        });
    }

    /**
     * The translation service started the translation, as its event or its API tells.
     *
     * @param translationUuid - The `request.uuid` of the translation.
     * @returns Whether the captioning moved.
     */
    public async translationStarted(translationUuid: string): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.lockedBy("translation_uuid", translationUuid, [CaptioningStatus.TRANSLATION_REQUESTED]);

            return captioning ? await this.transition(captioning.uuid, [CaptioningStatus.TRANSLATION_REQUESTED], CaptioningStatus.TRANSLATING, "none") !== null : false;
        });
    }

    /**
     * A part of the result of one target language arrived; the last one queues `TRANSLATION_READY`.
     * The row of the captioning is locked first, as for the transcription.
     *
     * @param translationUuid - The `request.uuid` of the translation.
     * @param language - The target language.
     * @param part - The part.
     * @returns Whether a track was waiting for it.
     */
    public async translationPart(translationUuid: string, language: string, part: ReceivedPart): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.lockedBy("translation_uuid", translationUuid, TRANSLATION_STATUSES);

            if (!captioning) return false;

            const track = await activeClient().track.findUnique({ where: { captioningUuid_language: { captioningUuid: captioning.uuid, language } } });

            if (!track || track.status !== TrackStatus.PENDING) return false;

            await this.keepPart(captioning.uuid, `translation:${language}`, part);
            await this.touch(captioning.uuid);
            await this.translationPartsCounted(captioning, language);

            return true;
        });
    }

    /**
     * One target language failed, or, without a language, the whole
     * translation: its open translated tracks fail by themselves.
     *
     * @param translationUuid - The `request.uuid` of the translation.
     * @param language - The target language, or `null` for the whole translation.
     * @param failure - Why.
     */
    public async translationFailed(translationUuid: string, language: string | null, failure: FailureBody): Promise<void> {
        await runTransaction(async () => {
            const captioning = await this.lockedBy("translation_uuid", translationUuid, TRANSLATION_STATUSES);

            if (!captioning) return;

            await this.failTracks(captioning.uuid, { kind: TrackKind.translated, statuses: [TrackStatus.PENDING], ...(language ? { language } : {}) }, Failures.ofTrack(failure, "track"));

            if (!language) await activeClient().captioning.update({ where: { uuid: captioning.uuid }, data: { translationDone: true } });

            await this.touch(captioning.uuid);
            await this.settle(captioning.uuid);
        });
    }

    /**
     * Every target language of a translation ended: the ones that failed fail
     * their tracks, the ones done wait for their results, still on their way,
     * and a target the translation service did not name at all fails with the
     * failure of the whole request when it tells one (`status: failed`), or
     * with `translation_not_reported`, so that it never waits for ever.
     *
     * @param translationUuid - The `request.uuid` of the translation.
     * @param targets - How each target language ended.
     * @param failure - Why the whole request failed, when none was done.
     */
    public async translationEnded(translationUuid: string, targets: readonly EndedTarget[], failure: FailureBody | null = null): Promise<void> {
        await runTransaction(async () => {
            const captioning = await this.lockedBy("translation_uuid", translationUuid, TRANSLATION_STATUSES);

            if (!captioning) return;

            await activeClient().captioning.update({ where: { uuid: captioning.uuid }, data: { translationDone: true } });

            for (const target of targets.filter((one) => one.status === "failed")) {
                await this.failTracks(captioning.uuid, { kind: TrackKind.translated, statuses: [TrackStatus.PENDING], language: target.language }, Failures.ofTrack(Failures.of("translation", target.reason_code ?? failure?.reason_code ?? "failed", "The translation into this language failed."), "track"));
            }

            const named = targets.map((target) => target.language);
            const unnamed = failure ?? Failures.of("translation", "not_reported", "The translation ended without telling how this language went.");

            await this.failTracks(captioning.uuid, { kind: TrackKind.translated, statuses: [TrackStatus.PENDING], notIn: named }, Failures.ofTrack(unnamed, "track"));
            await this.touch(captioning.uuid);
            await this.settle(captioning.uuid);
        });
    }

    /**
     * The translation service canceled the translation without this service
     * asking: its open translated tracks fail with `translation_canceled`. A
     * cancellation this service asked for finds the captioning ended, and is ignored.
     *
     * @param translationUuid - The `request.uuid` of the translation.
     * @returns Whether a captioning was waiting for it.
     */
    public async translationCanceled(translationUuid: string): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.lockedBy("translation_uuid", translationUuid, TRANSLATION_STATUSES);

            if (!captioning) return false;

            await activeClient().captioning.update({ where: { uuid: captioning.uuid }, data: { translationDone: true } });
            await this.failTracks(captioning.uuid, { kind: TrackKind.translated, statuses: [TrackStatus.PENDING] }, Failures.ofTrack(Failures.of("translation", "canceled", "The translation service canceled the translation."), "track"));
            await this.settle(captioning.uuid);

            return true;
        });
    }

    /**
     * The text of a translated track is ready: it is stored next. It is held
     * instead, until a review decides, when its translation reported pieces
     * to check, which are kept, or when the transcription it was translated
     * from did.
     *
     * @param uuid - The captioning.
     * @param language - The language of the track.
     * @param text - Its content.
     * @param review - What its translation reported for review, mapped to the times of the segments.
     * @returns Whether the track was waiting for it.
     */
    public async trackReady(uuid: string, language: string, text: ReadyText, review: readonly ReviewEntry[] = []): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, TRANSLATION_STATUSES);

            if (!captioning) return false;

            const held = review.length > 0 || CaptioningLedger.reviewOf(captioning).some((entry) => entry.stage === "transcription");
            const { count } = await activeClient().track.updateMany({
                where: { captioningUuid: uuid, language, status: TrackStatus.PENDING },
                data: { status: held ? TrackStatus.HELD : TrackStatus.READY, content: text.content, sha256: text.sha256, model: text.model },
            });

            await activeClient().resultPart.deleteMany({ where: { captioningUuid: uuid, origin: `translation:${language}` } });

            if (count === 0) return false;

            if (review.length > 0) {
                await activeClient().captioning.update({ where: { uuid }, data: { review: CaptioningLedger.sorted([...CaptioningLedger.reviewOf(captioning), ...review]) as unknown as Prisma.InputJsonValue } });
            }

            if (!held) await this.queue.enqueue(ProcessType.TRACK_PUBLICATION, { captioningUuid: uuid, language }, { priority: QUEUE_PRIORITY[captioning.priority] });
            await this.settle(uuid);

            return true;
        });
    }

    /**
     * A track failed by itself: its captioning goes on with the others, and
     * ends `completed_with_failures`, or `failed` when no track was stored.
     *
     * @param uuid - The captioning.
     * @param language - The language of the track.
     * @param failure - Why.
     * @returns Whether the track was open.
     */
    public async trackFailed(uuid: string, language: string, failure: FailureBody): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, WORKING_STATUSES);

            if (!captioning) return false;

            const count = await this.failTracks(uuid, { statuses: OPEN_TRACK_STATUSES, language }, Failures.ofTrack(failure, "track"));

            await activeClient().resultPart.deleteMany({ where: { captioningUuid: uuid, origin: `translation:${language}` } });
            await this.settle(uuid);

            return count > 0;
        });
    }

    /**
     * A ready track is sent to the file manager by the bus: it is `storing`
     * until the answer arrives. Sent again, by the sweeper or after a refusal
     * that passes, it stays `storing`.
     *
     * @param uuid - The captioning.
     * @param language - The language of the track.
     * @param send - Writes the order with the content of the track, in the same transaction.
     * @returns Whether the track was still to store.
     */
    public async trackStoring(uuid: string, language: string, send: (captioning: Captioning, track: Track) => Promise<void>): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, WORKING_STATUSES);

            if (!captioning) return false;

            const track = await activeClient().track.findUnique({ where: { captioningUuid_language: { captioningUuid: uuid, language } } });

            if (!track?.content || (track.status !== TrackStatus.READY && track.status !== TrackStatus.STORING)) return false;

            const storing = await activeClient().track.update({ where: { captioningUuid_language: { captioningUuid: uuid, language } }, data: { status: TrackStatus.STORING, storeAttempts: { increment: 1 } } });

            await send(captioning, storing);
            await this.settle(uuid);

            return true;
        });
    }

    /**
     * The file manager refused, by the bus, to store a track, as its contract
     * says it may (`attachment_refused`): a file that no longer exists
     * (`file_not_found`) fails the captioning; a refusal it calls not
     * retryable (`invalid_attachment`, `superseded`, `exists`,
     * `invalid_order` and the rest) fails the track with
     * `publication_<code>`, since the same order would be refused again; one
     * it calls retryable is tried again later, up to five times, and then fails
     * the track with `publication_retries_exhausted`.
     *
     * @param uuid - The captioning.
     * @param language - The language of the track.
     * @param failure - What the file manager told.
     * @returns Whether the track was waiting for it.
     */
    public async trackStoreRefused(uuid: string, language: string, failure: ReceivedFailure): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, WORKING_STATUSES);

            if (!captioning) return false;

            const track = await activeClient().track.findUnique({ where: { captioningUuid_language: { captioningUuid: uuid, language } } });

            if (!track || track.status !== TrackStatus.STORING) return false;

            if (failure.reason_code === "file_not_found") return await this.fail(uuid, Failures.remote("publication", failure));

            if (!failure.retryable) return await this.trackFailed(uuid, language, Failures.remote("publication", failure));

            if (track.storeAttempts >= STORE_MAX_ATTEMPTS) return await this.trackFailed(uuid, language, Failures.of("publication", "retries_exhausted", `The file manager refused the caption ${track.storeAttempts} times; the last time: ${failure.reason_code}: ${failure.message}`));

            await this.touch(uuid, "captioning.job");
            await this.queue.enqueue(ProcessType.TRACK_PUBLICATION, { captioningUuid: uuid, language }, { priority: QUEUE_PRIORITY[captioning.priority], availableAt: await DatabaseClock.after(30_000 * 2 ** (track.storeAttempts - 1)) });

            return true;
        });
    }

    /**
     * A track was stored, or the caption a person put there was kept: the
     * track ends, `caption_published` is written and the captioning closes
     * when it was the last one. When the store answers after the captioning
     * ended (it was canceled or failed while the caption was on its way), the
     * attachment exists all the same: the track is recorded `stored` and
     * `caption_published` says `after_end`. A second answer changes nothing.
     *
     * @param uuid - The captioning.
     * @param language - The language of the track.
     * @param key - The key of the attachment.
     * @param kept - Whether the caption of a person was kept instead.
     * @returns Whether the track was waiting for it.
     */
    public async trackPublished(uuid: string, language: string, key: string, kept: boolean): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [...WORKING_STATUSES, CaptioningStatus.CANCELED, CaptioningStatus.FAILED]);

            if (!captioning) return false;

            const ended = captioning.status === CaptioningStatus.CANCELED || captioning.status === CaptioningStatus.FAILED;
            const from: TrackStatus[] = ended ? [TrackStatus.READY, TrackStatus.STORING, TrackStatus.CANCELED, TrackStatus.FAILED] : [TrackStatus.READY, TrackStatus.STORING];
            const { count } = await activeClient().track.updateMany({
                where: { captioningUuid: uuid, language, status: { in: from }, storedAt: null },
                data: { status: kept ? TrackStatus.KEPT : TrackStatus.STORED, content: null, key, storedAt: await DatabaseClock.now(), ...(ended ? { failure: Prisma.DbNull } : {}) },
            });

            if (count === 0) return false;

            const track = await activeClient().track.findUniqueOrThrow({ where: { captioningUuid_language: { captioningUuid: uuid, language } } });

            await this.outbox.record([{
                name: "caption_published",
                body: { captioning: CaptioningLedger.referenceOf(captioning), file: { uuid: captioning.fileUuid }, track: { language, kind: track.kind, key, status: kept ? "kept" : "stored" }, ...(ended ? { after_end: true } : {}) },
            }]);

            if (ended) await this.noted(uuid, captioning.status, `track ${language} ${kept ? "kept" : "stored"} after the captioning ended`);
            else await this.settle(uuid);

            return true;
        });
    }

    /**
     * Moves a captioning on once its tracks changed: with no track waiting for
     * its text, it moves to `publishing`; with every track ended, it closes;
     * with tracks held for a review and every other one ended, it waits for
     * the review in `needs_review`. Locks the row first, so that two tracks
     * ending at once do not both miss it.
     *
     * @param uuid - The captioning.
     * @returns Whether it moved or closed now.
     */
    public async settle(uuid: string): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, WORKING_STATUSES);

            if (!captioning || TRANSCRIPTION_STATUSES.includes(captioning.status)) return false;

            const tracks = await activeClient().track.findMany({ where: { captioningUuid: uuid }, orderBy: [{ kind: "asc" }, { language: "asc" }] });

            if (tracks.length === 0 || tracks.some((track) => track.status === TrackStatus.PENDING)) return false;
            if (tracks.every((track) => FINAL_TRACK_STATUSES.includes(track.status))) return await this.close(captioning, tracks);
            if (tracks.some((track) => track.status === TrackStatus.HELD) && tracks.every((track) => track.status === TrackStatus.HELD || FINAL_TRACK_STATUSES.includes(track.status))) return await this.reviewRequired(captioning);

            const waitingOn: WaitingOn = tracks.some((track) => track.status === TrackStatus.STORING) ? "file_manager.store" : "captioning.job";

            if (captioning.status === CaptioningStatus.PUBLISHING) {
                if (captioning.waitingOn !== waitingOn) await this.touch(uuid, waitingOn);

                return false;
            }

            return await this.transition(uuid, [captioning.status], CaptioningStatus.PUBLISHING, waitingOn) !== null;
        });
    }

    /**
     * Fails a captioning that has not ended, with every open track, and tells
     * the other services to drop what they do for it.
     *
     * @param uuid - The captioning.
     * @param failure - Why.
     * @returns Whether it had not ended.
     */
    public async fail(uuid: string, failure: FailureBody): Promise<boolean> {
        return await runTransaction(async () => {
            const before = await this.locked(uuid, ACTIVE_STATUSES);

            if (!before) return false;

            const failed = await this.transition(uuid, ACTIVE_STATUSES, CaptioningStatus.FAILED, "none", failure.reason_code, { failure: failure as unknown as Prisma.InputJsonValue, finishedAt: await DatabaseClock.now() });

            if (!failed) return false;

            await this.closeTracks(uuid, TrackStatus.FAILED, Failures.ofTrack(failure, "captioning"));
            await this.remoteCleanup(before);
            await this.outbox.record([...this.cancelOrders(before), { name: "captioning_failed", body: { captioning: CaptioningLedger.referenceOf(failed), file: { uuid: failed.fileUuid }, failure } }]);

            return true;
        });
    }

    /**
     * Cancels a captioning that has not ended, and the work the other services do for it.
     *
     * @param uuid - The captioning.
     * @param reason - Why, kept in the history.
     * @returns The captioning after the cancellation, or `null` when it had ended.
     */
    public async cancel(uuid: string, reason = "canceled"): Promise<Captioning | null> {
        return await runTransaction(async () => {
            const before = await this.locked(uuid, ACTIVE_STATUSES);

            if (!before) return null;

            const canceled = await this.transition(uuid, ACTIVE_STATUSES, CaptioningStatus.CANCELED, "none", reason, { finishedAt: await DatabaseClock.now() });

            if (!canceled) return null;

            await this.closeTracks(uuid, TrackStatus.CANCELED, Failures.ofTrack(Failures.of("captioning", "canceled", "The captioning was canceled.", false), "captioning"));
            await this.remoteCleanup(before);
            await this.outbox.record([...this.cancelOrders(before), { name: "captioning_canceled", body: { captioning: CaptioningLedger.referenceOf(canceled), file: { uuid: canceled.fileUuid } } }]);

            return canceled;
        });
    }

    /**
     * Completes a captioning whose medium holds no speech and whose file has no
     * caption written by a person: there is nothing to caption, and it is not a failure.
     *
     * @param uuid - The captioning.
     * @param from - The status it was read in.
     * @returns Whether it was completed now.
     */
    public async completedWithoutSpeech(uuid: string, from: CaptioningStatus): Promise<boolean> {
        return await runTransaction(async () => {
            const before = await this.locked(uuid, [from]);

            if (!before) return false;

            const closed = await this.transition(uuid, [from], CaptioningStatus.COMPLETED, "none", "no_speech", { finishedAt: await DatabaseClock.now() });

            if (!closed) return false;

            await activeClient().track.deleteMany({ where: { captioningUuid: uuid } });
            await activeClient().resultPart.deleteMany({ where: { captioningUuid: uuid } });
            await this.remoteCleanup(before, true);
            await this.outbox.record([{ name: "captioning_completed", body: { captioning: CaptioningLedger.referenceOf(closed), file: { uuid: closed.fileUuid }, status: "completed", language: null, tracks: [] } }]);

            return true;
        });
    }

    /**
     * A review approved a captioning: it moves to `publishing`, its held
     * tracks are queued for their store, and it ends as any other once they
     * are stored. Only from `needs_review`, checked on the locked row, so that
     * two approvals at once store the tracks once.
     *
     * @param uuid - The captioning.
     * @returns Whether it waited for a review.
     */
    public async approved(uuid: string): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [CaptioningStatus.NEEDS_REVIEW]);

            if (!captioning) return false;

            const moved = await this.transition(uuid, [CaptioningStatus.NEEDS_REVIEW], CaptioningStatus.PUBLISHING, "captioning.job", "review_approved");

            if (!moved) return false;

            const held = await activeClient().track.findMany({ where: { captioningUuid: uuid, status: TrackStatus.HELD }, select: { language: true } });

            await activeClient().track.updateMany({ where: { captioningUuid: uuid, status: TrackStatus.HELD }, data: { status: TrackStatus.READY } });

            for (const track of held) await this.queue.enqueue(ProcessType.TRACK_PUBLICATION, { captioningUuid: uuid, language: track.language }, { priority: QUEUE_PRIORITY[captioning.priority] });

            await this.settle(uuid);

            return true;
        });
    }

    /**
     * A review rejected a captioning: it fails with `review_rejected` and its
     * held tracks with it; nothing more is stored. Only from `needs_review`.
     *
     * @param uuid - The captioning.
     * @returns Whether it waited for a review.
     */
    public async rejected(uuid: string): Promise<boolean> {
        return await runTransaction(async () => {
            if (!await this.locked(uuid, [CaptioningStatus.NEEDS_REVIEW])) return false;

            return await this.fail(uuid, Failures.of("review", "rejected", "A review rejected the texts of the captioning; its held tracks were not stored."));
        });
    }

    /**
     * A review sent a captioning back to the transcription: its tracks and
     * what was reported are discarded, and it starts again as it started the
     * first time, with the same uuid, targets and priority, a new read grant
     * (and every renewal of it again) and new requests (their names count the
     * retranscriptions), so that the other services do the work again. Only
     * from `needs_review`.
     *
     * @param uuid - The captioning.
     * @returns Whether it waited for a review.
     */
    public async retranscribed(uuid: string): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, [CaptioningStatus.NEEDS_REVIEW]);

            if (!captioning) return false;

            const discarded = await activeClient().track.count({ where: { captioningUuid: uuid } });
            const moved = await this.transition(uuid, [CaptioningStatus.NEEDS_REVIEW], CaptioningStatus.WAITING, "captioning.job", `a review asked to transcribe it again; ${discarded} tracks discarded`, {
                transcriptionUuid: null,
                translationUuid: null,
                translationDone: false,
                transcribedAt: null,
                language: null,
                languageDetectedAt: null,
                review: [],
                grantRenewals: 0,
                retranscriptions: { increment: 1 },
            });

            if (!moved) return false;

            await activeClient().track.deleteMany({ where: { captioningUuid: uuid } });
            await activeClient().resultPart.deleteMany({ where: { captioningUuid: uuid } });
            await this.queue.enqueue(ProcessType.CAPTIONING_START, { captioningUuid: uuid }, { priority: QUEUE_PRIORITY[captioning.priority] });

            return true;
        });
    }

    /**
     * What a captioning has to have reviewed, as it is kept.
     *
     * @param captioning - The captioning.
     * @returns The stretches to check; empty when there is none.
     */
    public static reviewOf(captioning: Pick<Captioning, "review">): ReviewEntry[] {
        return Array.isArray(captioning.review) ? captioning.review as unknown as ReviewEntry[] : [];
    }

    /**
     * The deadline of a captioning passed, by the clock of the database. The
     * first time, the order of its stage is sent again (`resend`, the same
     * request, which the other service takes only once) and a new deadline is
     * set; the second time, the stage times out: before the translation the
     * captioning fails with `<stage>_timeout`; from the translation on, its open
     * tracks fail with it, and the captioning closes with what was stored.
     *
     * @param uuid - The captioning.
     * @param resend - Sends the order of the stage again, in the same transaction.
     * @returns `resent`, `timed_out`, or `null` when the deadline had not passed or moved meanwhile.
     */
    public async deadlinePassed(uuid: string, resend: (captioning: Captioning) => Promise<void>): Promise<"resent" | "timed_out" | null> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, TIMED_STATUSES);

            if (!captioning || !await this.isDue(uuid)) return null;

            const stage = CaptioningLedger.stageOf(captioning);

            if (!captioning.resentAt) {
                await this.touch(uuid, undefined, true);
                await resend(captioning);

                return "resent";
            }

            await this.stageFailed(uuid, Failures.of(stage, "timeout", `Nothing moved the captioning while it was ${captioning.status.toLowerCase()}${captioning.waitingOn === "none" ? "" : `, waiting on ${captioning.waitingOn}`}, not even after its order was sent again.`));

            return "timed_out";
        });
    }

    /**
     * The stage a captioning is in cannot go on (its deadline passed twice, or
     * its order could not be delivered). Before the translation the captioning
     * fails; in the translation its open translated tracks fail by themselves,
     * and in the publication every open track does, and the captioning goes
     * on, or closes, with what was stored. A captioning that waits for a review
     * has no stage running and is left as it is.
     *
     * @param uuid - The captioning.
     * @param failure - Why.
     * @returns Whether the captioning had not ended.
     */
    public async stageFailed(uuid: string, failure: FailureBody): Promise<boolean> {
        return await runTransaction(async () => {
            const captioning = await this.locked(uuid, TIMED_STATUSES);

            if (!captioning) return false;

            if (TRANSLATION_STATUSES.includes(captioning.status) || captioning.status === CaptioningStatus.PUBLISHING) {
                const translating = TRANSLATION_STATUSES.includes(captioning.status);

                await this.failTracks(uuid, { statuses: OPEN_TRACK_STATUSES, ...(translating ? { kind: TrackKind.translated } : {}) }, Failures.ofTrack(failure, "track"));

                if (translating) await activeClient().captioning.update({ where: { uuid }, data: { translationDone: true } });
                if (await this.settle(uuid)) return true;
            }

            return await this.fail(uuid, failure);
        });
    }

    /**
     * The stage of a captioning, as failures name it.
     *
     * @param captioning - The captioning.
     * @returns The stage it is in.
     */
    public static stageOf(captioning: Pick<Captioning, "status" | "waitingOn">): FailureStage {
        switch (captioning.status) {
            case CaptioningStatus.WAITING:
                return captioning.waitingOn.startsWith("file_manager.") ? "file_manager" : "captioning";
            case CaptioningStatus.TRANSCRIPTION_REQUESTED:
            case CaptioningStatus.TRANSCRIBING:
                return "transcription";
            case CaptioningStatus.TRANSLATION_REQUESTED:
            case CaptioningStatus.TRANSLATING:
                return "translation";
            case CaptioningStatus.PUBLISHING:
                return "publication";
            default:
                return "captioning";
        }
    }

    private async transcriptionPartsCounted(captioning: Captioning): Promise<boolean> {
        if (!await this.partsComplete(captioning.uuid, "transcription")) return false;

        const moved = await this.transition(captioning.uuid, TRANSCRIPTION_STATUSES, CaptioningStatus.TRANSCRIBED, "captioning.job", undefined, { transcribedAt: await DatabaseClock.now() });

        if (moved) await this.queue.enqueue(ProcessType.TRANSCRIPT_READY, { captioningUuid: captioning.uuid }, { priority: QUEUE_PRIORITY[captioning.priority] });

        return moved !== null;
    }

    private async translationPartsCounted(captioning: Captioning, language: string): Promise<boolean> {
        if (!await this.partsComplete(captioning.uuid, `translation:${language}`)) return false;

        await this.queue.enqueue(ProcessType.TRANSLATION_READY, { captioningUuid: captioning.uuid, language }, { priority: QUEUE_PRIORITY[captioning.priority] });

        return true;
    }

    private async keepPart(uuid: string, origin: string, part: ReceivedPart): Promise<void> {
        await activeClient().resultPart.createMany({
            data: [{
                captioningUuid: uuid,
                origin,
                index: part.index,
                count: part.count,
                payload: {
                    language: part.language,
                    sha256: part.sha256,
                    model: part.model,
                    segments: part.segments,
                    ...(part.reviewRanges ? { reviewRanges: part.reviewRanges } : {}),
                    ...(part.reviewItems ? { reviewItems: part.reviewItems } : {}),
                } as unknown as Prisma.InputJsonValue,
            }],
            skipDuplicates: true,
        });
    }

    private async partsComplete(uuid: string, origin: string): Promise<boolean> {
        const [received, first] = await Promise.all([
            activeClient().resultPart.count({ where: { captioningUuid: uuid, origin } }),
            activeClient().resultPart.findFirst({ where: { captioningUuid: uuid, origin }, select: { count: true } }),
        ]);

        return first !== null && received >= first.count;
    }

    private async close(captioning: Captioning, tracks: readonly Track[]): Promise<boolean> {
        const stored = tracks.filter((track) => track.status === TrackStatus.STORED || track.status === TrackStatus.KEPT).length;
        const outcomes: TrackOutcomeBody[] = tracks.map((track) => ({
            language: track.language,
            kind: track.kind,
            status: track.status === TrackStatus.STORED ? "stored" : track.status === TrackStatus.KEPT ? "kept" : "failed",
            ...(track.key ? { key: track.key } : {}),
            ...(track.status === TrackStatus.FAILED ? { reason_code: (track.failure as { reason_code?: string } | null)?.reason_code ?? "captioning_failed" } : {}),
        }));

        if (stored === 0) return await this.fail(captioning.uuid, Failures.strongest(tracks));

        const status = stored === tracks.length ? CaptioningStatus.COMPLETED : CaptioningStatus.COMPLETED_WITH_FAILURES;
        const closed = await this.transition(captioning.uuid, [captioning.status], status, "none", status === CaptioningStatus.COMPLETED ? undefined : `${tracks.length - stored} of ${tracks.length} tracks failed`, { finishedAt: await DatabaseClock.now() });

        if (!closed) return false;

        await activeClient().resultPart.deleteMany({ where: { captioningUuid: captioning.uuid } });
        await this.remoteCleanup(captioning, true);
        await this.outbox.record([{
            name: "captioning_completed",
            body: { captioning: CaptioningLedger.referenceOf(closed), file: { uuid: closed.fileUuid }, status: status === CaptioningStatus.COMPLETED ? "completed" : "completed_with_failures", language: closed.language, tracks: outcomes },
        }]);

        return true;
    }

    /**
     * Every text of a captioning is ready, some tracks are held for a review
     * and the others ended: it waits in `needs_review`, with no deadline. The
     * parts of its results are no longer needed, its read grants are revoked
     * (a retranscription asks for new ones) and `captioning_review_required`
     * tells what to check.
     *
     * @param captioning - The captioning, locked.
     * @returns Whether it moved.
     */
    private async reviewRequired(captioning: Captioning): Promise<boolean> {
        const moved = await this.transition(captioning.uuid, [captioning.status], CaptioningStatus.NEEDS_REVIEW, "captioning.review");

        if (!moved) return false;

        await activeClient().resultPart.deleteMany({ where: { captioningUuid: captioning.uuid } });
        await this.releaseGrants(moved);
        await this.outbox.record([{
            name: "captioning_review_required",
            body: { captioning: CaptioningLedger.referenceOf(moved), file: { uuid: moved.fileUuid }, language: moved.language, review: CaptioningLedger.reviewOf(moved) },
        }]);

        return true;
    }

    /**
     * Revokes the read grants of a captioning that goes on without reading its
     * file, as when it ends, and forgets them.
     *
     * @param captioning - The captioning.
     */
    private async releaseGrants(captioning: Captioning): Promise<void> {
        const grants = (captioning.grants as unknown as string[]) ?? [];

        if (!this.revokesGrants || grants.length === 0) return;

        if (this.revokesByBus) await this.outbox.record(this.revokeOrders(captioning, grants));
        else await this.queue.enqueue(ProcessType.REMOTE_CANCELLATION, { captioningUuid: captioning.uuid, grantUuids: grants });

        await activeClient().captioning.update({ where: { uuid: captioning.uuid }, data: { grants: [] } });
    }

    /**
     * The stretches to check in the order they are shown: the transcription
     * first, then each language, each by its start.
     *
     * @param entries - The stretches.
     * @returns The same, sorted.
     */
    private static sorted(entries: readonly ReviewEntry[]): ReviewEntry[] {
        const stage = (entry: ReviewEntry): number => entry.stage === "transcription" ? 0 : 1;

        return [...entries].sort((one, other) => stage(one) - stage(other) || (one.language ?? "").localeCompare(other.language ?? "") || one.start_ms - other.start_ms || one.end_ms - other.end_ms);
    }

    private async failTracks(uuid: string, which: { statuses: readonly TrackStatus[]; kind?: TrackKind; language?: string; notIn?: readonly string[] }, failure: TrackFailureBody): Promise<number> {
        const { count } = await activeClient().track.updateMany({
            where: {
                captioningUuid: uuid,
                status: { in: [...which.statuses] },
                ...(which.kind ? { kind: which.kind } : {}),
                ...(which.language ? { language: which.language } : which.notIn ? { language: { notIn: [...which.notIn] } } : {}),
            },
            data: { status: TrackStatus.FAILED, content: null, failure: failure as unknown as Prisma.InputJsonValue },
        });

        return count;
    }

    private async closeTracks(uuid: string, status: TrackStatus, failure: TrackFailureBody): Promise<void> {
        await activeClient().track.updateMany({
            where: { captioningUuid: uuid, status: { in: [...UNENDED_TRACK_STATUSES] } },
            data: { status, content: null, failure: failure as unknown as Prisma.InputJsonValue },
        });
        await activeClient().resultPart.deleteMany({ where: { captioningUuid: uuid } });
    }

    private async keepGrant(captioning: Captioning, grantUuid: string): Promise<void> {
        const grants = (captioning.grants as unknown as string[]) ?? [];

        if (!grants.includes(grantUuid)) await activeClient().captioning.update({ where: { uuid: captioning.uuid }, data: { grants: [...grants, grantUuid] } });
    }

    /**
     * Whether the deadline of a captioning passed, by the clock of the database.
     * Raw SQL because the comparison must use the clock of the database, which
     * wrote the deadline, and not the clock of this host.
     *
     * @param uuid - The captioning.
     * @returns Whether it passed.
     */
    private async isDue(uuid: string): Promise<boolean> {
        const [row] = await activeClient().$queryRaw<{ due: boolean | null }[]>(Prisma.sql`SELECT ("deadline_at" <= now()) AS "due" FROM "captioning"."captioning" WHERE "uuid" = ${uuid}::uuid`);

        return row?.due === true;
    }

    /**
     * Locks the row of a captioning and reads it, when it is in one of the
     * statuses given. Raw SQL for the lock, which Prisma cannot take
     * (`SELECT ... FOR UPDATE`).
     *
     * @param uuid - The captioning.
     * @param statuses - The statuses it may be in.
     * @returns The captioning, or `null`.
     */
    private async locked(uuid: string, statuses: readonly CaptioningStatus[]): Promise<Captioning | null> {
        await activeClient().$executeRaw(Prisma.sql`SELECT 1 FROM "captioning"."captioning" WHERE "uuid" = ${uuid}::uuid FOR UPDATE`);

        const captioning = await activeClient().captioning.findUnique({ where: { uuid } });

        return captioning && statuses.includes(captioning.status) ? captioning : null;
    }

    /**
     * Locks the row of the captioning that sent a request, by its
     * `request.uuid`. Raw SQL for the lock, which Prisma cannot take; the
     * column is one of two fixed names.
     *
     * @param column - Which request.
     * @param requestUuid - The `request.uuid`.
     * @param statuses - The statuses it may be in.
     * @returns The captioning, or `null`.
     */
    private async lockedBy(column: "transcription_uuid" | "translation_uuid", requestUuid: string, statuses: readonly CaptioningStatus[]): Promise<Captioning | null> {
        const rows = await activeClient().$queryRaw<{ uuid: string }[]>(Prisma.sql`
            SELECT "uuid" FROM "captioning"."captioning"
            WHERE ${Prisma.raw(`"${column}"`)} = ${requestUuid}::uuid
              AND "status"::text IN (${Prisma.join(statuses.map((status) => Prisma.sql`${status}`))})
            LIMIT 1
            FOR UPDATE`);

        return rows[0] ? await this.locked(rows[0].uuid, statuses) : null;
    }

    private async refreshed(uuid: string): Promise<Captioning> {
        return await activeClient().captioning.findUniqueOrThrow({ where: { uuid } });
    }

    /**
     * Moves a captioning from one of the statuses given to another, with what
     * it waits for, a new deadline and the step in its history. Raw SQL so
     * that the step is appended to the history, and the deadline counted by
     * the clock of the database, in the statement that checks the status;
     * Prisma can do neither.
     *
     * @param uuid - The captioning.
     * @param from - The statuses it may be in.
     * @param to - The status it moves to.
     * @param waitingOn - What it waits for then.
     * @param reason - Why, kept in the history.
     * @param data - Other columns to write with the move.
     * @returns The captioning after the move, or `null` when it was not in any of `from`.
     */
    private async transition(uuid: string, from: readonly CaptioningStatus[], to: CaptioningStatus, waitingOn: WaitingOn, reason?: string, data: Prisma.CaptioningUpdateInput = {}): Promise<Captioning | null> {
        const step = { status: to.toLowerCase(), ...(reason ? { reason } : {}) };
        const final = FINAL_STATUSES.includes(to);
        const deadline = final || to === CaptioningStatus.NEEDS_REVIEW ? Prisma.sql`NULL` : Prisma.sql`now() + (${this.timeouts[to] ?? 0}::int * interval '1 second')`;
        const moved = await activeClient().$executeRaw(Prisma.sql`
            UPDATE "captioning"."captioning"
            SET "status" = ${to}::"captioning"."CaptioningStatus",
                "history" = "history" || jsonb_build_array(${JSON.stringify(step)}::jsonb || jsonb_build_object('at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),
                "waiting_on" = ${final ? "none" : waitingOn},
                "deadline_at" = ${deadline},
                "last_progress_at" = now(),
                "resent_at" = NULL,
                "updated_at" = now()
            WHERE "uuid" = ${uuid}::uuid
              AND "status"::text IN (${Prisma.join(from.map((status) => Prisma.sql`${status}`))})`);

        if (moved === 0) return null;

        return Object.keys(data).length > 0 ? await activeClient().captioning.update({ where: { uuid }, data }) : await this.refreshed(uuid);
    }

    /**
     * Records progress of a captioning that has not ended and does not wait
     * for a review: a new deadline from now for its status, and, when given,
     * what it waits for. Raw SQL so that
     * the deadline is counted from the clock of the database for the status
     * the row is in, which Prisma cannot express.
     *
     * @param uuid - The captioning.
     * @param waitingOn - What it waits for now, when it changed.
     * @param resent - Whether the order of its stage was just sent again; any other progress clears the mark.
     */
    private async touch(uuid: string, waitingOn?: WaitingOn, resent = false): Promise<void> {
        const seconds = Prisma.join(Object.entries(this.timeouts).map(([status, value]) => Prisma.sql`WHEN ${status} THEN ${value}::int`), " ");
        await activeClient().$executeRaw(Prisma.sql`
            UPDATE "captioning"."captioning"
            SET "waiting_on" = COALESCE(${waitingOn ?? null}::varchar, "waiting_on"),
                "deadline_at" = now() + ((CASE "status"::text ${seconds} ELSE 0 END) * interval '1 second'),
                "last_progress_at" = now(),
                "resent_at" = CASE WHEN ${resent} THEN now() ELSE NULL END,
                "updated_at" = now()
            WHERE "uuid" = ${uuid}::uuid
              AND "status"::text IN (${Prisma.join(TIMED_STATUSES.map((status) => Prisma.sql`${status}`))})`);
    }

    /**
     * Notes in the history of a captioning something that happened without a
     * move. Raw SQL to append to a JSON array, which Prisma cannot do.
     *
     * @param uuid - The captioning.
     * @param status - Its status.
     * @param reason - What happened.
     */
    private async noted(uuid: string, status: CaptioningStatus, reason: string): Promise<void> {
        const step = { status: status.toLowerCase(), reason };
        await activeClient().$executeRaw(Prisma.sql`
            UPDATE "captioning"."captioning"
            SET "history" = "history" || jsonb_build_array(${JSON.stringify(step)}::jsonb || jsonb_build_object('at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),
                "updated_at" = now()
            WHERE "uuid" = ${uuid}::uuid`);
    }

    private static facts(media: MediaFacts): Prisma.CaptioningUpdateInput {
        return {
            ...(media.rendition !== undefined ? { rendition: media.rendition } : {}),
            ...(media.libraryProvider !== undefined ? { libraryProvider: media.libraryProvider, libraryExternalId: media.libraryExternalId ?? null } : {}),
            ...(media.fileName !== undefined ? { fileName: media.fileName } : {}),
        };
    }

    /**
     * Tells the other services what a captioning that ended no longer needs:
     * through their API, by `REMOTE_CANCELLATION`, the requests still running
     * (also one whose call was on its way when the captioning ended); and its
     * read grants, revoked with `revoke_read_grant` in this transaction when
     * the file manager takes that order by the bus, or else through its API.
     *
     * @param captioning - The captioning, as it was before it ended.
     * @param completed - Whether it completed, so that nothing runs any more.
     */
    private async remoteCleanup(captioning: Captioning, completed = false): Promise<void> {
        const transcriptionUuid = !completed && !this.ordersOnBus && captioning.transcriptionUuid && (captioning.status === CaptioningStatus.WAITING || TRANSCRIPTION_STATUSES.includes(captioning.status)) ? captioning.transcriptionUuid : null;
        const translationUuid = !completed && !this.ordersOnBus && captioning.translationUuid && !captioning.translationDone && (TRANSLATION_STATUSES.includes(captioning.status) || captioning.status === CaptioningStatus.TRANSCRIBED || captioning.status === CaptioningStatus.WAITING) ? captioning.translationUuid : null;
        const grants = this.revokesGrants ? (captioning.grants as unknown as string[]) ?? [] : [];

        if (this.revokesByBus && grants.length > 0) await this.outbox.record(this.revokeOrders(captioning, grants));

        const grantUuids = this.revokesByBus ? [] : grants;

        if (!transcriptionUuid && !translationUuid && grantUuids.length === 0) return;

        const details: RemoteCancellationDetails = {
            captioningUuid: captioning.uuid,
            ...(transcriptionUuid ? { transcriptionUuid } : {}),
            ...(translationUuid ? { translationUuid } : {}),
            ...(grantUuids.length > 0 ? { grantUuids } : {}),
        };

        await this.queue.enqueue(ProcessType.REMOTE_CANCELLATION, details);
    }

    /**
     * Revokes a read grant issued for a captioning that had already ended, so
     * that its address does not work until it expires: by the bus or through
     * the API, as for the grants of a captioning that ends. Runs in the
     * transaction of the caller, which holds the lock of the row.
     *
     * @param uuid - The captioning.
     * @param grantUuid - The grant.
     */
    private async revokeLate(uuid: string, grantUuid: string): Promise<void> {
        if (!this.revokesGrants) return;

        const captioning = await activeClient().captioning.findUnique({ where: { uuid } });

        if (!captioning || !FINAL_STATUSES.includes(captioning.status)) return;

        await this.noted(uuid, captioning.status, `read grant ${grantUuid} issued after the captioning ended, revoked`);

        if (this.revokesByBus) {
            await this.outbox.record(this.revokeOrders(captioning, [grantUuid]));

            return;
        }

        await this.queue.enqueue(ProcessType.REMOTE_CANCELLATION, { captioningUuid: uuid, grantUuids: [grantUuid] });
    }

    /**
     * The orders `revoke_read_grant` of read grants of a captioning: the
     * grant in `grant` when there is one, otherwise in `grants`, at most
     * `REVOKE_MAX_GRANTS` per order. The file manager answers with
     * `read_grant_revoked` or `read_grant_revocation_refused`, which this
     * service does not need: a grant the file manager does not know counts as
     * revoked, and every grant expires after `MEDIA_GRANT_SECONDS` anyway.
     *
     * @param captioning - The captioning.
     * @param grantUuids - The grants, at least one.
     * @returns The orders.
     */
    public revokeOrders(captioning: Pick<Captioning, "uuid">, grantUuids: readonly string[]): ServiceEvent[] {
        const orders: ServiceEvent[] = [];

        for (let start = 0; start < grantUuids.length; start += REVOKE_MAX_GRANTS) {
            const chunk = grantUuids.slice(start, start + REVOKE_MAX_GRANTS);
            const [only] = chunk;
            const named = chunk.length === 1 && only !== undefined ? { grant: { uuid: only } } : { grants: chunk.map((uuid) => ({ uuid })) };

            orders.push({
                name: "revoke_read_grant",
                namespace: this.fileManagerNamespace,
                body: { request: { uuid: randomUUID(), reference: captioning.uuid }, requester: this.namespace, ...named },
            });
        }

        return orders;
    }

    private cancelOrders(captioning: Captioning): ServiceEvent[] {
        if (!this.ordersOnBus) return [];

        const orders: ServiceEvent[] = [];

        if (TRANSCRIPTION_STATUSES.includes(captioning.status) && captioning.transcriptionUuid) {
            orders.push({ name: "cancel_transcription", namespace: this.transcriptionNamespace, body: { request: { uuid: captioning.transcriptionUuid } } });
        }

        if (TRANSLATION_STATUSES.includes(captioning.status) && captioning.translationUuid && !captioning.translationDone) {
            orders.push({ name: "cancel_translation", namespace: this.translationNamespace, body: { request: { uuid: captioning.translationUuid } } });
        }

        return orders;
    }
}
