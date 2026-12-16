import { Injectable } from "@nestjs/common";
import type { ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { CaptioningLedger, TRANSCRIPTION_STATUSES } from "../captionings/captioning-ledger";
import { ReviewRangesSchema } from "../captionings/captioning.schemas";
import { InboundService } from "../captionings/inbound.service";
import { TranscriptionClient } from "../clients/transcription.client";
import { Dispatcher } from "./dispatcher";
import { ServiceOutcomes } from "./service-outcomes";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/** What the transcription service says while it works on a request, as opposed to while the request waits in its queue. */
const RUNNING = new Set(["transcribing", "assembling"]);

/**
 * `TRANSCRIPTION_POLL`: reads the transcription of a captioning through the API
 * of the transcription service until it ends; then hands its result or its
 * failure to {@link InboundService}, exactly as the events would, with the
 * fingerprint the service gave, so that a result changed on its way is found.
 * When the service reports it running, the captioning moves to
 * `transcribing`. It waits `POLL_INTERVAL_MS` while the transcription is young
 * and longer as it ages (see {@link Dispatcher.pollDelayMs}). With `both`, it
 * runs only if no event arrived in time.
 */
@Injectable()
export class TranscriptionPollRunner implements ProcessRunner {
    public constructor(
        private readonly prisma: PrismaService,
        private readonly transcription: TranscriptionClient,
        private readonly inbound: InboundService,
        private readonly ledger: CaptioningLedger,
        private readonly dispatcher: Dispatcher,
        private readonly outcomes: ServiceOutcomes,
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

        const requestUuid = captioning.transcriptionUuid;

        try {
            const remote = await this.transcription.get(requestUuid);

            if (remote.status === "completed") {
                const { transcript } = await this.transcription.result(requestUuid);

                await this.inbound.transcriptionPart(requestUuid, { index: 0, count: 1, language: transcript.language, sha256: transcript.sha256 ?? "", segments: transcript.segments, model: null, reviewRanges: ReviewRangesSchema.parse(transcript.review) });

                return { id: process.id, result: "succeeded", reason: "completed" };
            }

            if (remote.status === "failed" || remote.status === "rejected") {
                await this.inbound.transcriptionFailed(requestUuid, remote.failure ?? { reason_code: "failed", message: "The transcription failed.", retryable: true });

                return { id: process.id, result: "succeeded", reason: "failed" };
            }

            if (remote.status === "canceled") {
                await this.inbound.transcriptionCanceled(requestUuid);

                return { id: process.id, result: "succeeded", reason: "canceled" };
            }

            if (RUNNING.has(remote.status)) await this.ledger.transcriptionStarted(requestUuid);

            return { id: process.id, result: "notYet", reason: `the transcription is ${remote.status}`, retryAfterMs: this.dispatcher.pollDelayMs(remote.created_at) };
        } catch (error) {
            const verdict = await this.outcomes.judge(process, error);

            if (verdict.action !== "fail") return verdict.outcome;

            await this.ledger.fail(captioningUuid, verdict.failure);

            return { id: process.id, result: "skipped", reason: verdict.failure.reason_code };
        }
    }
}
