import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ProcessStatus, ProcessType, type ProcessQueue } from "@prisma/client";
import { runTransaction } from "../../database/transaction-context";
import { CaptioningLedger } from "../captionings/captioning-ledger";
import Failures from "../captionings/failures";
import { EventOutbox } from "../events/event-outbox";
import { GrantVault } from "../events/security/grant-vault";
import { ProcessQueueService } from "../queue/process-queue.service";
import { RoutedWorker } from "../queue/routed.worker";
import { MediaProvisionRunner } from "../work/media-provision.runner";
import { StartRunner } from "../work/start.runner";
import { TrackPublicationRunner } from "../work/track-publication.runner";
import { RemoteCancellationRunner } from "../work/remote-cancellation.runner";
import { RetranslationRunner } from "../work/retranslation.runner";
import { TranscriptReadyRunner } from "../work/transcript-ready.runner";
import { TranscriptionPollRunner } from "../work/transcription-poll.runner";
import { TranslationPollRunner } from "../work/translation-poll.runner";
import { TranslationReadyRunner } from "../work/translation-ready.runner";
import { CaptioningSweeper } from "./captioning-sweeper";
import { RetentionRunner } from "./runners/retention.runner";
import type { FailureStage } from "../../types/captionings/failure.types";
import type { NotificationBody } from "../../types/events/event.types";
import type { RemoteCancellationDetails, RetentionCleanupDetails, TrackJobDetails } from "../../types/queue/process-details.types";
import type { ProcessRoutes, ProcessUpdate } from "../../types/queue/process-queue.types";

const RETENTION_TARGETS: readonly RetentionCleanupDetails["target"][] = [
    "finished_job",
    "failed_job",
    "service_call",
    "audit_entry",
    "message",
    "received_message",
    "metric",
    "captioning",
    "deleted_record",
];

/** The jobs whose failure fails one track rather than the whole captioning. */
const TRACK_JOBS: ReadonlySet<ProcessType> = new Set([ProcessType.TRANSLATION_READY, ProcessType.TRACK_PUBLICATION, ProcessType.RETRANSLATION]);

/** The stage a job works for, which names its failure when it runs out of attempts without saying why. */
const STAGE_OF_JOB: Readonly<Partial<Record<ProcessType, FailureStage>>> = {
    [ProcessType.CAPTIONING_START]: "captioning",
    [ProcessType.MEDIA_PROVISION]: "file_manager",
    [ProcessType.TRANSCRIPTION_POLL]: "transcription",
    [ProcessType.TRANSCRIPT_READY]: "captioning",
    [ProcessType.TRANSLATION_POLL]: "translation",
    [ProcessType.TRANSLATION_READY]: "translation",
    [ProcessType.TRACK_PUBLICATION]: "publication",
    [ProcessType.RETRANSLATION]: "translation",
};

/**
 * The background worker: the start, polls, results and track publications of
 * every captioning, the sweep of the captionings past their deadline
 * (`SWEEP_INTERVAL_MS`) and the retention sweep.
 *
 * A job that ends in FAILED publishes `notification_generated` in the same
 * transaction that records the failure, and fails what it belongs to: one
 * track, or the whole captioning. Each route names the kinds its runs may
 * queue (`feeds`), which the worker looks for again as soon as one ends
 * instead of at its next look at the queue; what the subscriber queues is
 * found at that next look. `REMOTE_CANCELLATION` belongs to a
 * captioning that already ended: its failure changes nothing of it and raises
 * `remote_cancel_undelivered` instead. The address of a read grant a job
 * carried never stays on a job that ended.
 */
@Injectable()
export class ServiceWorker extends RoutedWorker {
    protected readonly name = "service-worker";

    protected readonly maxAttempts: number;

    protected readonly minIntervalMs: number;

    protected readonly maxIntervalMs: number;

    protected readonly routes: ProcessRoutes;

    private lastRetentionAt = 0;

    private lastSweepAt = 0;

    public constructor(
        queue: ProcessQueueService,
        private readonly config: ConfigService,
        private readonly outbox: EventOutbox,
        private readonly ledger: CaptioningLedger,
        start: StartRunner,
        provision: MediaProvisionRunner,
        transcriptionPoll: TranscriptionPollRunner,
        transcriptReady: TranscriptReadyRunner,
        translationPoll: TranslationPollRunner,
        translationReady: TranslationReadyRunner,
        publication: TrackPublicationRunner,
        retention: RetentionRunner,
        cancellation: RemoteCancellationRunner,
        retranslation: RetranslationRunner,
        private readonly sweeper: CaptioningSweeper,
    ) {
        super(queue);

        const concurrency = config.getOrThrow<number>("WORKER_CONCURRENCY");

        this.maxAttempts = config.getOrThrow<number>("WORKER_MAX_ATTEMPTS");
        this.minIntervalMs = config.getOrThrow<number>("WORKER_POLL_MIN_MS");
        this.maxIntervalMs = config.getOrThrow<number>("WORKER_POLL_MAX_MS");
        this.routes = {
            [ProcessType.CAPTIONING_START]: { runner: start, concurrency: config.getOrThrow<number>("WORKER_PLAN_CONCURRENCY"), feeds: [ProcessType.TRANSCRIPT_READY, ProcessType.TRANSCRIPTION_POLL, ProcessType.REMOTE_CANCELLATION] },
            [ProcessType.MEDIA_PROVISION]: { runner: provision, concurrency: config.getOrThrow<number>("WORKER_PLAN_CONCURRENCY"), feeds: [ProcessType.TRANSCRIPTION_POLL, ProcessType.REMOTE_CANCELLATION] },
            [ProcessType.TRANSCRIPTION_POLL]: { runner: transcriptionPoll, concurrency, feeds: [ProcessType.TRANSCRIPT_READY, ProcessType.REMOTE_CANCELLATION] },
            [ProcessType.TRANSCRIPT_READY]: { runner: transcriptReady, concurrency: 2, feeds: [ProcessType.TRANSLATION_POLL, ProcessType.TRANSLATION_READY, ProcessType.TRACK_PUBLICATION, ProcessType.REMOTE_CANCELLATION] },
            [ProcessType.TRANSLATION_POLL]: { runner: translationPoll, concurrency, feeds: [ProcessType.TRANSLATION_READY, ProcessType.REMOTE_CANCELLATION] },
            [ProcessType.TRANSLATION_READY]: { runner: translationReady, concurrency: 2, feeds: [ProcessType.TRACK_PUBLICATION, ProcessType.REMOTE_CANCELLATION] },
            [ProcessType.TRACK_PUBLICATION]: { runner: publication, concurrency, feeds: [ProcessType.REMOTE_CANCELLATION] },
            [ProcessType.RETENTION_CLEANUP]: { runner: retention, concurrency: 1 },
            [ProcessType.REMOTE_CANCELLATION]: { runner: cancellation, concurrency },
            [ProcessType.RETRANSLATION]: { runner: retranslation, concurrency, feeds: [ProcessType.TRANSLATION_POLL, ProcessType.REMOTE_CANCELLATION] },
        };
    }

    /**
     * How long a job may keep waiting. A job of a captioning waits as long as
     * its captioning may: the deadline of the captioning, which the sweeper
     * enforces stage by stage, is what ends a poll of a long remote queue or a
     * service that does not accept the key of this one, so those jobs have no
     * ceiling of their own. `REMOTE_CANCELLATION` waits through its rounds
     * (about a day); the retention keeps the default.
     *
     * @param type - The kind of work.
     * @returns Milliseconds, or null for no ceiling.
     */
    protected override maxWaitMsFor(type: ProcessType): number | null {
        if (type === ProcessType.REMOTE_CANCELLATION) return 26 * 60 * 60 * 1000;
        if (type === ProcessType.RETENTION_CLEANUP) return super.maxWaitMsFor(type);

        return null;
    }

    /**
     * Writes the result of a job; a job that ran out of attempts also fails
     * its track or its captioning and raises an alert, all in one transaction.
     *
     * @param process - The job.
     * @param update - What to write.
     */
    protected override async saveResult(process: ProcessQueue, update: ProcessUpdate): Promise<void> {
        const written = ServiceWorker.scrubbed(process, update);

        if (update.status !== ProcessStatus.FAILED) {
            await super.saveResult(process, written);

            return;
        }

        const details = (update.details ?? process.details) as unknown as Partial<TrackJobDetails>;
        const stage = STAGE_OF_JOB[process.type] ?? "captioning";
        const message = "The captioning could not go on after several attempts.";
        const failure = details.failureCode ? Failures.fromCode(details.failureCode, message) : Failures.of(stage, "retries_exhausted", message);

        await runTransaction(async () => {
            await super.saveResult(process, written);

            if (process.type === ProcessType.REMOTE_CANCELLATION) {
                await this.alert(this.undelivered(process, update));

                return;
            }

            if (details.captioningUuid && details.language && TRACK_JOBS.has(process.type)) await this.ledger.trackFailed(details.captioningUuid, details.language, failure);
            else if (details.captioningUuid) await this.ledger.fail(details.captioningUuid, failure);

            await this.alert({
                kind: "captioning_job_failed",
                severity: "error",
                details_version: 1,
                details: {
                    job_type: process.type,
                    ...(details.captioningUuid ? { captioning_uuid: details.captioningUuid } : {}),
                    ...(details.language ? { language: details.language } : {}),
                    reason_code: failure.reason_code,
                    attempts: update.attempts,
                },
            });
        });
    }

    /**
     * A job that did not fail is written with the others that ended with it,
     * without the address of a read grant once it ended; a failed job is
     * written on its own, in the transaction that fails what it belongs to.
     *
     * @param process - The job.
     * @param update - What its run decided.
     * @returns The update to write with the others, or null for a failed job.
     */
    protected override writtenWithOthers(process: ProcessQueue, update: ProcessUpdate): ProcessUpdate | null {
        return update.status === ProcessStatus.FAILED ? null : ServiceWorker.scrubbed(process, update);
    }

    /**
     * The update of a job that ended, without the address of a read grant it carried.
     *
     * @param process - The job.
     * @param update - What its run decided.
     * @returns The update to write.
     */
    private static scrubbed(process: ProcessQueue, update: ProcessUpdate): ProcessUpdate {
        const ended = update.status !== ProcessStatus.PENDING && update.status !== ProcessStatus.RETRYING;

        if (!ended) return update;

        return { ...update, details: GrantVault.scrubbed(update.details ?? process.details as unknown as NonNullable<ProcessUpdate["details"]>) };
    }

    /**
     * The alert of a captioning that ended while the other services could not be told.
     *
     * @param process - The `REMOTE_CANCELLATION` job.
     * @param update - What is written of it.
     * @returns The notification.
     */
    private undelivered(process: ProcessQueue, update: ProcessUpdate): NotificationBody {
        const details = (update.details ?? process.details) as unknown as RemoteCancellationDetails;

        return {
            kind: "remote_cancel_undelivered",
            severity: "warning",
            details_version: 1,
            details: {
                captioning_uuid: details.captioningUuid,
                ...(details.transcriptionUuid ? { transcription_uuid: details.transcriptionUuid } : {}),
                ...(details.translationUuid ? { translation_uuid: details.translationUuid } : {}),
                grants: details.grantUuids?.length ?? 0,
                rounds: details.rounds ?? 0,
                attempts: update.attempts,
            },
        };
    }

    private async alert(notification: NotificationBody): Promise<void> {
        await this.outbox.record([{ name: "notification_generated", body: { notification } }]);
    }

    /**
     * Sweeps the captionings every `SWEEP_INTERVAL_MS` and queues the
     * retention sweep every `RETENTION_INTERVAL_MS`.
     */
    protected override async onIdle(): Promise<void> {
        if (Date.now() - this.lastSweepAt >= this.config.getOrThrow<number>("SWEEP_INTERVAL_MS")) {
            this.lastSweepAt = Date.now();
            await this.sweeper.sweep();
        }

        if (Date.now() - this.lastRetentionAt < this.config.getOrThrow<number>("RETENTION_INTERVAL_MS")) return;

        this.lastRetentionAt = Date.now();

        await this.queue.enqueueMany(ProcessType.RETENTION_CLEANUP, RETENTION_TARGETS.map((target) => ({ target })));
    }
}
