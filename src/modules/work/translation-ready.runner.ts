import { Injectable } from "@nestjs/common";
import type { ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { CaptioningLedger, TRANSLATION_STATUSES } from "../captionings/captioning-ledger";
import Failures from "../captionings/failures";
import SubtitleFormats from "../tracks/subtitle-formats";
import { ResultParts } from "./result-parts";
import type { ReviewEntry } from "../../types/captionings/review.types";
import type { TrackJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/**
 * `TRANSLATION_READY`: once every part of the translation into one language
 * arrived, joins them a page at a time, checks their fingerprint, writes the
 * track as WebVTT and queues its publication. A result that does not match
 * fails only its track, with `translation_result_mismatch`.
 *
 * The pieces the translation left without translation for review
 * (`target.review`, the same in every part) name segments by their index in
 * the transcript sent; they are kept with the times of those segments, which
 * every translated segment repeats, and the target language. When there is
 * any, the track is held instead of stored until a review decides.
 */
@Injectable()
export class TranslationReadyRunner implements ProcessRunner {
    public constructor(
        private readonly prisma: PrismaService,
        private readonly ledger: CaptioningLedger,
        private readonly parts: ResultParts,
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

        const joined = await this.parts.join(captioningUuid, `translation:${language}`);

        if (!joined) {
            await this.ledger.trackFailed(captioningUuid, language, Failures.of("translation", "result_mismatch", "The parts of the translation do not match its fingerprint."));

            return { id: process.id, result: "skipped", reason: "translation_result_mismatch" };
        }

        const review = (joined.first.reviewItems ?? []).flatMap((item): ReviewEntry[] => {
            const segment = joined.segments[item.index];

            return segment ? [{ stage: "translation", language, start_ms: segment.start_ms, end_ms: segment.end_ms, reason: item.reason }] : [];
        });

        await this.ledger.trackReady(captioningUuid, language, { content: SubtitleFormats.vtt(joined.segments), sha256: joined.first.sha256, model: joined.first.model }, review);

        return { id: process.id, result: "succeeded", reason: `${joined.segments.length} segments` };
    }
}
