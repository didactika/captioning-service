import { Injectable } from "@nestjs/common";
import type { ProcessQueue } from "@prisma/client";
import { TranscriptionClient } from "../clients/transcription.client";
import { TranslationClient } from "../clients/translation.client";
import type { RemoteCancellationDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/**
 * `REMOTE_CANCELLATION`: with `SERVICES_TRANSPORT=api`, tells transcription or
 * translation through their API that the work a canceled captioning asked of
 * them is no longer wanted. On the bus the cancellation orders do it instead.
 * A request they no longer know counts as canceled.
 */
@Injectable()
export class RemoteCancellationRunner implements ProcessRunner {
    public constructor(
        private readonly transcription: TranscriptionClient,
        private readonly translation: TranslationClient,
    ) {}

    /**
     * Runs the job.
     *
     * @param process - The job.
     * @returns How it went.
     */
    public async run(process: ProcessQueue): Promise<ProcessOutcome> {
        const { transcriptionUuid, translationUuid } = process.details as unknown as RemoteCancellationDetails;

        try {
            if (transcriptionUuid) await this.transcription.cancel(transcriptionUuid);
            if (translationUuid) await this.translation.cancel(translationUuid);
        } catch (error) {
            return { id: process.id, result: "retry", error: error instanceof Error ? error : new Error(String(error)) };
        }

        return { id: process.id, result: "succeeded", reason: "the other services were told" };
    }
}
