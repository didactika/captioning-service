import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma, ProcessStatus, ProcessType, TrackStatus, type ProcessQueue } from "@prisma/client";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { CaptioningLedger } from "../captionings/captioning-ledger";
import { EventOutbox } from "../events/event-outbox";
import { ProcessQueueService } from "../queue/process-queue.service";
import { RoutedWorker } from "../queue/routed.worker";
import { MediaProvisionRunner } from "../work/media-provision.runner";
import { StartRunner } from "../work/start.runner";
import { TrackPublicationRunner } from "../work/track-publication.runner";
import { RemoteCancellationRunner } from "../work/remote-cancellation.runner";
import { TranscriptReadyRunner } from "../work/transcript-ready.runner";
import { TranscriptionPollRunner } from "../work/transcription-poll.runner";
import { TranslationPollRunner } from "../work/translation-poll.runner";
import { TranslationReadyRunner } from "../work/translation-ready.runner";
import { RetentionRunner } from "./runners/retention.runner";
import type { RetentionCleanupDetails, TrackJobDetails } from "../../types/queue/process-details.types";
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
];

/** The jobs whose failure fails one track rather than the whole captioning. */
const TRACK_JOBS: ReadonlySet<ProcessType> = new Set([ProcessType.TRANSLATION_READY, ProcessType.TRACK_PUBLICATION]);

/**
 * The background worker: the start, polls, results and track publications of
 * every captioning, and the retention sweep.
 *
 * A job that ends in FAILED publishes `notification_generated` in the same
 * transaction that records the failure, and fails what it belongs to: one
 * track, or the whole captioning.
 */
@Injectable()
export class ServiceWorker extends RoutedWorker {
    protected readonly name = "service-worker";

    protected readonly maxAttempts: number;

    protected readonly minIntervalMs: number;

    protected readonly maxIntervalMs: number;

    protected readonly routes: ProcessRoutes;

    private lastRetentionAt = 0;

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
    ) {
        super(queue);

        const concurrency = config.getOrThrow<number>("WORKER_CONCURRENCY");

        this.maxAttempts = config.getOrThrow<number>("WORKER_MAX_ATTEMPTS");
        this.minIntervalMs = config.getOrThrow<number>("WORKER_POLL_MIN_MS");
        this.maxIntervalMs = config.getOrThrow<number>("WORKER_POLL_MAX_MS");
        this.routes = {
            [ProcessType.CAPTIONING_START]: { runner: start, concurrency: config.getOrThrow<number>("WORKER_PLAN_CONCURRENCY") },
            [ProcessType.MEDIA_PROVISION]: { runner: provision, concurrency: config.getOrThrow<number>("WORKER_PLAN_CONCURRENCY") },
            [ProcessType.TRANSCRIPTION_POLL]: { runner: transcriptionPoll, concurrency },
            [ProcessType.TRANSCRIPT_READY]: { runner: transcriptReady, concurrency: 2 },
            [ProcessType.TRANSLATION_POLL]: { runner: translationPoll, concurrency },
            [ProcessType.TRANSLATION_READY]: { runner: translationReady, concurrency: 2 },
            [ProcessType.TRACK_PUBLICATION]: { runner: publication, concurrency },
            [ProcessType.RETENTION_CLEANUP]: { runner: retention, concurrency: 1 },
            [ProcessType.REMOTE_CANCELLATION]: { runner: cancellation, concurrency },
        };
    }

    /**
     * Writes the result of a job; a job that ran out of attempts also fails
     * its track or its captioning and raises an alert, all in one transaction.
     *
     * @param process - The job.
     * @param update - What to write.
     */
    protected override async saveResult(process: ProcessQueue, update: ProcessUpdate): Promise<void> {
        if (update.status !== ProcessStatus.FAILED) {
            await super.saveResult(process, update);

            return;
        }

        const details = (update.details ?? process.details) as unknown as Partial<TrackJobDetails>;
        const failure = { reason_code: details.failureCode ?? "retries_exhausted", message: "The captioning could not go on after several attempts.", retryable: true };

        await runTransaction(async () => {
            await super.saveResult(process, update);

            if (details.captioningUuid && details.language && TRACK_JOBS.has(process.type)) {
                await activeClient().track.updateMany({
                    where: { captioningUuid: details.captioningUuid, language: details.language, status: { in: [TrackStatus.PENDING, TrackStatus.READY] } },
                    data: { status: TrackStatus.FAILED, content: null, failure: failure as Prisma.InputJsonValue },
                });
                await this.ledger.closeIfDone(details.captioningUuid);
            } else if (details.captioningUuid) {
                await this.ledger.fail(details.captioningUuid, failure);
            }

            await this.outbox.record([{
                name: "notification_generated",
                body: {
                    notification: {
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
                    },
                },
            }]);
        });
    }

    /**
     * Queues the retention sweep every `RETENTION_INTERVAL_MS`.
     */
    protected override async onIdle(): Promise<void> {
        const every = this.config.getOrThrow<number>("RETENTION_INTERVAL_MS");

        if (Date.now() - this.lastRetentionAt < every) return;

        this.lastRetentionAt = Date.now();

        await this.queue.enqueueMany(ProcessType.RETENTION_CLEANUP, RETENTION_TARGETS.map((target) => ({ target })));
    }
}
