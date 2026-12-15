import { Injectable } from "@nestjs/common";
import type { ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { CaptioningLedger, TRANSCRIPTION_STATUSES } from "../captionings/captioning-ledger";
import { InboundService } from "../captionings/inbound.service";
import { TranscriptionClient } from "../clients/transcription.client";
import SegmentFingerprint from "../tracks/segment-fingerprint";
import { Dispatcher } from "./dispatcher";
import ServiceOutcomes from "./service-outcomes";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/**
 * `TRANSCRIPTION_POLL`: reads the transcription of a captioning through the API
 * of the transcription service, every `POLL_INTERVAL_MS`, until it ends; then
 * hands its result or its failure to {@link InboundService}, exactly as the
 * events would. With `both`, it runs only if no event arrived in time.
 */
@Injectable()
export class TranscriptionPollRunner implements ProcessRunner {
    public constructor(
        private readonly prisma: PrismaService,
        private readonly transcription: TranscriptionClient,
        private readonly inbound: InboundService,
        private readonly ledger: CaptioningLedger,
        private readonly dispatcher: Dispatcher,
    ) {}

    /**
     * Runs the job.
     *
     * @param process - The job.
     * @returns How it went.
     */
    public async run(process: ProcessQueue): Promise<ProcessOutcome> {
        const { captioningUuid } = process.details as unknown as CaptioningJobDetails;
        const captioning = await this.prisma.captioning.findUnique({ where: { uuid: captioningUuid } });

        if (!captioning || !TRANSCRIPTION_STATUSES.includes(captioning.status) || !captioning.transcriptionUuid) return { id: process.id, result: "skipped", reason: "the captioning is no longer transcribing" };
        if (await this.prisma.resultPart.count({ where: { captioningUuid, origin: "transcription" } }) > 0) return { id: process.id, result: "succeeded", reason: "the result already arrived" };

        try {
            const remote = await this.transcription.get(captioning.transcriptionUuid);

            if (remote.status === "completed") {
                const { transcript } = await this.transcription.result(captioning.transcriptionUuid);

                await this.inbound.transcriptionPart(captioning.transcriptionUuid, { index: 0, count: 1, language: transcript.language, sha256: SegmentFingerprint.of(transcript.segments), segments: transcript.segments, model: null });

                return { id: process.id, result: "succeeded", reason: "completed" };
            }

            if (remote.status === "failed") {
                await this.inbound.transcriptionFailed(captioning.transcriptionUuid, remote.failure ?? { reason_code: "failed", message: "The transcription failed.", retryable: true });

                return { id: process.id, result: "succeeded", reason: "failed" };
            }

            if (remote.status === "canceled") {
                await this.ledger.fail(captioningUuid, { reason_code: "transcription_canceled", message: "The transcription was canceled.", retryable: true });

                return { id: process.id, result: "succeeded", reason: "canceled" };
            }

            return { id: process.id, result: "notYet", reason: `the transcription is ${remote.status}`, retryAfterMs: this.dispatcher.pollIntervalMs };
        } catch (error) {
            const verdict = ServiceOutcomes.judge(process, error);

            if (verdict.action !== "fail") return verdict.outcome;

            await this.ledger.fail(captioningUuid, { reason_code: verdict.code, message: verdict.message, retryable: true });

            return { id: process.id, result: "skipped", reason: verdict.code };
        }
    }
}
