import { Injectable } from "@nestjs/common";
import { Prisma, ProcessType, TrackStatus, type ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { CaptioningLedger, TRANSLATION_STATUSES } from "../captionings/captioning-ledger";
import { QUEUE_PRIORITY } from "../captionings/captionings.service";
import { ProcessQueueService } from "../queue/process-queue.service";
import SubtitleFormats from "../tracks/subtitle-formats";
import { TranscriptReadyRunner } from "./transcript-ready.runner";
import type { TrackJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/**
 * `TRANSLATION_READY`: once every part of the translation into one language
 * arrived, joins them, checks their fingerprint, writes the track as WebVTT
 * and queues its publication. A result that does not match fails only its track.
 */
@Injectable()
export class TranslationReadyRunner implements ProcessRunner {
    public constructor(
        private readonly prisma: PrismaService,
        private readonly ledger: CaptioningLedger,
        private readonly queue: ProcessQueueService,
    ) {}

    /**
     * Runs the job.
     *
     * @param process - The job.
     * @returns How it went.
     */
    public async run(process: ProcessQueue): Promise<ProcessOutcome> {
        const { captioningUuid, language } = process.details as unknown as TrackJobDetails;
        const captioning = await this.prisma.captioning.findUnique({ where: { uuid: captioningUuid } });

        if (!captioning || !TRANSLATION_STATUSES.includes(captioning.status)) return { id: process.id, result: "skipped", reason: "the captioning is no longer translating" };

        const origin = `translation:${language}`;
        const joined = TranscriptReadyRunner.join(await this.prisma.resultPart.findMany({ where: { captioningUuid, origin } }));

        await runTransaction(async () => {
            if (joined) {
                await activeClient().track.updateMany({
                    where: { captioningUuid, language, status: TrackStatus.PENDING },
                    data: { status: TrackStatus.READY, content: SubtitleFormats.vtt(joined.segments), sha256: joined.first.sha256, model: joined.first.model },
                });
                await this.queue.enqueue(ProcessType.TRACK_PUBLICATION, { captioningUuid, language }, { priority: QUEUE_PRIORITY[captioning.priority] });
            } else {
                await activeClient().track.updateMany({
                    where: { captioningUuid, language, status: TrackStatus.PENDING },
                    data: { status: TrackStatus.FAILED, failure: { reason_code: "result_mismatch", message: "The parts of the translation do not match its fingerprint.", retryable: true } as Prisma.InputJsonValue },
                });
                await this.ledger.closeIfDone(captioningUuid);
            }

            await activeClient().resultPart.deleteMany({ where: { captioningUuid, origin } });
        });

        return joined ? { id: process.id, result: "succeeded", reason: `${joined.segments.length} segments` } : { id: process.id, result: "skipped", reason: "result_mismatch" };
    }
}
