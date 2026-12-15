import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CaptioningStatus, Prisma, ProcessType, TrackStatus, type Captioning } from "@prisma/client";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { EventOutbox } from "../events/event-outbox";
import { ProcessQueueService } from "../queue/process-queue.service";
import type { CaptioningReferenceBody, FailureBody, ServiceEvent, TrackOutcomeBody } from "../../types/events/event.types";

/** The statuses of a captioning that is still being worked on. */
/** While the transcription service has the captioning: asked for, then started. */
export const TRANSCRIPTION_STATUSES: readonly CaptioningStatus[] = [CaptioningStatus.TRANSCRIPTION_REQUESTED, CaptioningStatus.TRANSCRIBING];

/** While the translation service has the captioning: asked for, then started. */
export const TRANSLATION_STATUSES: readonly CaptioningStatus[] = [CaptioningStatus.TRANSLATION_REQUESTED, CaptioningStatus.TRANSLATING];

/** Once the transcription was asked for and until the captioning ends: its tracks may be published. */
export const WORKING_STATUSES: readonly CaptioningStatus[] = [...TRANSCRIPTION_STATUSES, CaptioningStatus.TRANSCRIBED, ...TRANSLATION_STATUSES];

/** Every status of a captioning that has not ended. */
export const ACTIVE_STATUSES: readonly CaptioningStatus[] = [CaptioningStatus.WAITING, ...WORKING_STATUSES];

/** The statuses a track ends in. */
export const FINAL_TRACK_STATUSES: readonly TrackStatus[] = [TrackStatus.STORED, TrackStatus.KEPT, TrackStatus.FAILED, TrackStatus.CANCELED];

/**
 * The only place that moves a captioning from one status to another. Every
 * move is conditional on the status the caller saw and runs in the
 * transaction of the caller, so that a status, the events and orders it
 * writes and the jobs it queues are written together or not at all.
 *
 * A captioning ends with exactly one of `captioning_completed`,
 * `captioning_failed` or `captioning_canceled`. When it fails or is canceled
 * while the other services work on it, they are told by `cancel_transcription`
 * or `cancel_translation`, if orders are sent on the bus; through their API, a
 * late result is simply discarded.
 */
@Injectable()
export class CaptioningLedger {
    private readonly ordersOnBus: boolean;

    private readonly transcriptionNamespace: string;

    private readonly translationNamespace: string;

    public constructor(
        config: ConfigService,
        private readonly outbox: EventOutbox,
        private readonly queue: ProcessQueueService,
    ) {
        this.ordersOnBus = config.getOrThrow<string>("SERVICES_TRANSPORT") !== "api";
        this.transcriptionNamespace = config.getOrThrow<string>("TRANSCRIPTION_EVENT_NAMESPACE");
        this.translationNamespace = config.getOrThrow<string>("TRANSLATION_EVENT_NAMESPACE");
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
     * Moves a captioning to a status, only if it is in one of the statuses given.
     *
     * @param uuid - The captioning.
     * @param from - The statuses it may be in.
     * @param to - The status it moves to.
     * @param data - Other columns to write with the move.
     * @param reason - Why, kept in the history.
     * @returns The captioning after the move, or `null` when it was not in any of `from`.
     */
    public async move(uuid: string, from: readonly CaptioningStatus[], to: CaptioningStatus, data: Prisma.CaptioningUpdateInput = {}, reason?: string): Promise<Captioning | null> {
        return await runTransaction(async () => {
            const step = { status: to.toLowerCase(), ...(reason ? { reason } : {}) };
            // Raw SQL so that the step is appended to the history in the same statement that checks the status; Prisma cannot append to a JSON array.
            const moved = await activeClient().$executeRaw(Prisma.sql`
                UPDATE "captioning"."captioning"
                SET "status" = ${to}::"captioning"."CaptioningStatus",
                    "history" = "history" || jsonb_build_array(${JSON.stringify(step)}::jsonb || jsonb_build_object('at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),
                    "updated_at" = now()
                WHERE "uuid" = ${uuid}::uuid
                  AND "status" IN (${Prisma.join(from.map((status) => Prisma.sql`${status}::"captioning"."CaptioningStatus"`))})`);

            if (moved === 0) return null;

            return await activeClient().captioning.update({ where: { uuid }, data });
        });
    }

    /**
     * Fails a captioning that is still being worked on, with every open track.
     *
     * @param uuid - The captioning.
     * @param failure - Why.
     * @returns Whether it was still being worked on.
     */
    public async fail(uuid: string, failure: FailureBody): Promise<boolean> {
        return await runTransaction(async () => {
            const before = await activeClient().captioning.findUnique({ where: { uuid } });
            const failed = await this.move(uuid, ACTIVE_STATUSES, CaptioningStatus.FAILED, { failure: failure as unknown as Prisma.InputJsonValue, finishedAt: new Date() }, failure.reason_code);

            if (!failed || !before) return false;

            await this.closeTracks(uuid, TrackStatus.FAILED, failure);
            await this.cancelThroughApi(before);
            await this.outbox.record([...this.cancelOrders(before), { name: "captioning_failed", body: { captioning: CaptioningLedger.referenceOf(failed), file: { uuid: failed.fileUuid }, failure } }]);

            return true;
        });
    }

    /**
     * Cancels a captioning that is still being worked on, and the work the
     * other services are doing for it.
     *
     * @param uuid - The captioning.
     * @param reason - Why, kept in the history.
     * @returns The captioning after the cancellation, or `null` when it was not being worked on.
     */
    public async cancel(uuid: string, reason = "canceled"): Promise<Captioning | null> {
        return await runTransaction(async () => {
            const before = await activeClient().captioning.findUnique({ where: { uuid } });
            const canceled = await this.move(uuid, ACTIVE_STATUSES, CaptioningStatus.CANCELED, { finishedAt: new Date() }, reason);

            if (!canceled || !before) return null;

            await this.closeTracks(uuid, TrackStatus.CANCELED, null);
            await this.cancelThroughApi(before);
            await this.outbox.record([...this.cancelOrders(before), { name: "captioning_canceled", body: { captioning: CaptioningLedger.referenceOf(canceled), file: { uuid: canceled.fileUuid } } }]);

            return canceled;
        });
    }

    /**
     * Closes a captioning once every one of its tracks has ended: `completed` when at least one track was stored
     * or kept, `failed` otherwise. The row is locked first, so that two tracks
     * ending at once do not both miss the close.
     *
     * @param uuid - The captioning.
     * @returns Whether it was closed now.
     */
    public async closeIfDone(uuid: string): Promise<boolean> {
        return await runTransaction(async () => {
            // Raw SQL to lock the row; Prisma has no SELECT ... FOR UPDATE.
            await activeClient().$executeRaw(Prisma.sql`SELECT 1 FROM "captioning"."captioning" WHERE "uuid" = ${uuid}::uuid FOR UPDATE`);

            const captioning = await activeClient().captioning.findUnique({ where: { uuid }, include: { tracks: { orderBy: [{ kind: "asc" }, { language: "asc" }] } } });

            if (!captioning || !WORKING_STATUSES.includes(captioning.status)) return false;
            if (captioning.tracks.length === 0 || captioning.tracks.some((track) => !(FINAL_TRACK_STATUSES as TrackStatus[]).includes(track.status))) return false;

            const ok = captioning.tracks.some((track) => track.status === TrackStatus.STORED || track.status === TrackStatus.KEPT);
            const outcomes: TrackOutcomeBody[] = captioning.tracks.map((track) => ({
                language: track.language,
                kind: track.kind,
                status: track.status === TrackStatus.STORED ? "stored" : track.status === TrackStatus.KEPT ? "kept" : "failed",
                ...(track.key ? { key: track.key } : {}),
                ...(track.status === TrackStatus.FAILED ? { reason_code: (track.failure as { reason_code?: string } | null)?.reason_code ?? "failed" } : {}),
            }));

            if (!ok) {
                const failure: FailureBody = { reason_code: "no_track_stored", message: "No caption track could be stored.", retryable: true };
                const failed = await this.move(uuid, [captioning.status], CaptioningStatus.FAILED, { failure: failure as unknown as Prisma.InputJsonValue, finishedAt: new Date() }, failure.reason_code);

                if (failed) await this.outbox.record([{ name: "captioning_failed", body: { captioning: CaptioningLedger.referenceOf(failed), file: { uuid: failed.fileUuid }, failure } }]);

                return failed !== null;
            }

            const closed = await this.move(uuid, [captioning.status], CaptioningStatus.COMPLETED, { finishedAt: new Date() });

            if (!closed) return false;

            await activeClient().resultPart.deleteMany({ where: { captioningUuid: uuid } });
            await this.outbox.record([{ name: "captioning_completed", body: { captioning: CaptioningLedger.referenceOf(closed), file: { uuid: closed.fileUuid }, language: closed.language, tracks: outcomes } }]);

            return true;
        });
    }

    /**
     * Completes a captioning whose medium holds no speech: there is nothing to
     * caption, and it is not a failure.
     *
     * @param uuid - The captioning.
     * @returns Whether it was completed now.
     */
    public async completeWithoutSpeech(uuid: string): Promise<boolean> {
        return await runTransaction(async () => {
            const closed = await this.move(uuid, [...TRANSCRIPTION_STATUSES, CaptioningStatus.TRANSCRIBED], CaptioningStatus.COMPLETED, { finishedAt: new Date() }, "no_speech");

            if (!closed) return false;

            await activeClient().track.deleteMany({ where: { captioningUuid: uuid } });
            await activeClient().resultPart.deleteMany({ where: { captioningUuid: uuid } });
            await this.outbox.record([{ name: "captioning_completed", body: { captioning: CaptioningLedger.referenceOf(closed), file: { uuid: closed.fileUuid }, language: null, tracks: [] } }]);

            return true;
        });
    }

    private async closeTracks(uuid: string, status: TrackStatus, failure: FailureBody | null): Promise<void> {
        await activeClient().track.updateMany({
            where: { captioningUuid: uuid, status: { in: [TrackStatus.PENDING, TrackStatus.READY] } },
            data: { status, content: null, ...(failure ? { failure: failure as unknown as Prisma.InputJsonValue } : {}) },
        });
        await activeClient().resultPart.deleteMany({ where: { captioningUuid: uuid } });
    }

    private async cancelThroughApi(captioning: Captioning): Promise<void> {
        if (this.ordersOnBus) return;

        const transcriptionUuid = TRANSCRIPTION_STATUSES.includes(captioning.status) ? captioning.transcriptionUuid : null;
        const translationUuid = TRANSLATION_STATUSES.includes(captioning.status) && !captioning.translationDone ? captioning.translationUuid : null;

        if (!transcriptionUuid && !translationUuid) return;

        await this.queue.enqueue(ProcessType.REMOTE_CANCELLATION, { captioningUuid: captioning.uuid, ...(transcriptionUuid ? { transcriptionUuid } : {}), ...(translationUuid ? { translationUuid } : {}) });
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
