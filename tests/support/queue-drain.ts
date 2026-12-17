import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ProcessStatus, ProcessType } from "@prisma/client";
import { PrismaService } from "../../src/database/prisma.service";
import { ProcessQueueService } from "../../src/modules/queue/process-queue.service";
import { MediaProvisionRunner } from "../../src/modules/work/media-provision.runner";
import { StartRunner } from "../../src/modules/work/start.runner";
import { TrackPublicationRunner } from "../../src/modules/work/track-publication.runner";
import { RemoteCancellationRunner } from "../../src/modules/work/remote-cancellation.runner";
import { RetranslationRunner } from "../../src/modules/work/retranslation.runner";
import { TranscriptReadyRunner } from "../../src/modules/work/transcript-ready.runner";
import { TranscriptionPollRunner } from "../../src/modules/work/transcription-poll.runner";
import { TranslationPollRunner } from "../../src/modules/work/translation-poll.runner";
import { TranslationReadyRunner } from "../../src/modules/work/translation-ready.runner";
import { RetentionRunner } from "../../src/modules/worker/runners/retention.runner";
import type { ProcessRunner } from "../../src/types/queue/process-queue.types";
import type { DrainedOutcome } from "./types/queue-drain.types";

/**
 * Runs queued jobs one by one, in the order they were queued, whatever their
 * time to run, until none is left that can run now: a job that waits
 * (`notYet`) or must be tried again (`retry`) stays queued and is not run again
 * in the same drain.
 *
 * @param app - The application.
 * @param types - Only jobs of these types; every type when left out.
 * @returns The outcome of every job run.
 */
export async function drainQueue(app: NestFastifyApplication, types?: readonly ProcessType[]): Promise<DrainedOutcome[]> {
    const prisma = app.get(PrismaService);
    const runners: Record<ProcessType, ProcessRunner> = {
        [ProcessType.CAPTIONING_START]: app.get(StartRunner),
        [ProcessType.MEDIA_PROVISION]: app.get(MediaProvisionRunner),
        [ProcessType.TRANSCRIPTION_POLL]: app.get(TranscriptionPollRunner),
        [ProcessType.TRANSCRIPT_READY]: app.get(TranscriptReadyRunner),
        [ProcessType.TRANSLATION_POLL]: app.get(TranslationPollRunner),
        [ProcessType.TRANSLATION_READY]: app.get(TranslationReadyRunner),
        [ProcessType.TRACK_PUBLICATION]: app.get(TrackPublicationRunner),
        [ProcessType.RETENTION_CLEANUP]: app.get(RetentionRunner),
        [ProcessType.REMOTE_CANCELLATION]: app.get(RemoteCancellationRunner),
        [ProcessType.RETRANSLATION]: app.get(RetranslationRunner),
    };
    const outcomes: DrainedOutcome[] = [];
    const waiting = new Set<number>();

    for (;;) {
        const job = await prisma.processQueue.findFirst({
            where: { status: ProcessStatus.PENDING, ...(types ? { type: { in: [...types] } } : {}), id: { notIn: [...waiting] } },
            orderBy: { id: "asc" },
        });

        if (!job) return outcomes;

        const outcome = await runners[job.type].run(job);

        outcomes.push({ ...outcome, type: job.type });

        if (outcome.result === "notYet" || outcome.result === "retry") {
            waiting.add(job.id);

            if (outcome.result === "retry") {
                await prisma.processQueue.update({ where: { id: job.id }, data: { attempts: { increment: 1 }, ...(outcome.newDetails ? { details: outcome.newDetails as object } : {}) } });
            }

            continue;
        }

        const status = outcome.result === "succeeded" ? ProcessStatus.COMPLETED : outcome.result === "skipped" ? ProcessStatus.SKIPPED : ProcessStatus.FAILED;

        await app.get(ProcessQueueService).saveResults([{ id: job.id, status, attempts: job.attempts + 1, ...(outcome.newDetails ? { details: outcome.newDetails } : {}) }]);
    }
}
