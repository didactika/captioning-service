import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CaptioningStatus, ProcessType, TrackStatus, type ProcessQueue } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../../database/prisma.service";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { CaptioningLedger } from "../captionings/captioning-ledger";
import { QUEUE_PRIORITY } from "../captionings/captionings.service";
import { ProcessQueueService } from "../queue/process-queue.service";
import SegmentFingerprint from "../tracks/segment-fingerprint";
import SubtitleFormats from "../tracks/subtitle-formats";
import { Dispatcher } from "./dispatcher";
import ServiceOutcomes from "./service-outcomes";
import type { SegmentBody } from "../../types/events/event.types";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/** A part of a result as {@link InboundService} keeps it. */
export interface KeptPart {
    readonly language: string | null;
    readonly sha256: string;
    readonly model: string | null;
    readonly segments: SegmentBody[];
}

/**
 * `TRANSCRIPT_READY`: once every part of the transcription arrived, joins them
 * and checks their fingerprint, writes the original track as WebVTT in the
 * language of the speech, and, when fewer than `TRANSLATION_MAX_IN_FLIGHT`
 * captionings are being translated, sends `translate_content` for the target
 * languages other than that one. A medium without speech completes the
 * captioning with no tracks.
 */
@Injectable()
export class TranscriptReadyRunner implements ProcessRunner {
    private readonly maxInFlight: number;

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
        private readonly ledger: CaptioningLedger,
        private readonly queue: ProcessQueueService,
        private readonly dispatcher: Dispatcher,
    ) {
        this.maxInFlight = config.getOrThrow<number>("TRANSLATION_MAX_IN_FLIGHT");
    }

    /**
     * Joins the parts of a result, in order, and checks the fingerprint.
     *
     * @param parts - The parts kept.
     * @returns The segments, or `null` when a part is missing or the fingerprint does not match.
     */
    public static join(parts: readonly { index: number; count: number; payload: unknown }[]): { segments: SegmentBody[]; first: KeptPart } | null {
        const ordered = [...parts].sort((one, other) => one.index - other.index);
        const first = ordered[0]?.payload as KeptPart | undefined;

        if (!first || ordered.length < ordered[0]!.count) return null;

        const segments = ordered.flatMap((part) => (part.payload as KeptPart).segments);

        return SegmentFingerprint.of(segments) === first.sha256 ? { segments, first } : null;
    }

    /**
     * Runs the job.
     *
     * @param process - The job.
     * @returns How it went.
     */
    public async run(process: ProcessQueue): Promise<ProcessOutcome> {
        const { captioningUuid } = process.details as unknown as CaptioningJobDetails;
        const captioning = await this.prisma.captioning.findUnique({ where: { uuid: captioningUuid } });

        if (!captioning || captioning.status !== CaptioningStatus.TRANSCRIBING) return { id: process.id, result: "skipped", reason: "the captioning is no longer transcribing" };

        const joined = TranscriptReadyRunner.join(await this.prisma.resultPart.findMany({ where: { captioningUuid, origin: "transcription" } }));

        if (!joined) {
            await this.ledger.fail(captioningUuid, { reason_code: "result_mismatch", message: "The parts of the transcription do not match its fingerprint.", retryable: true });

            return { id: process.id, result: "skipped", reason: "result_mismatch" };
        }

        if (joined.segments.length === 0) {
            await this.ledger.completeWithoutSpeech(captioningUuid);

            return { id: process.id, result: "succeeded", reason: "no speech" };
        }

        const language = joined.first.language ?? captioning.language ?? captioning.sourceLanguage ?? "und";
        const targets = (captioning.targets as unknown as string[]).filter((target) => target !== language);

        if (targets.length > 0 && await this.prisma.captioning.count({ where: { status: CaptioningStatus.TRANSLATING } }) >= this.maxInFlight) {
            return { id: process.id, result: "notYet", reason: "TRANSLATION_MAX_IN_FLIGHT reached", retryAfterMs: 5000 };
        }

        const translationUuid = randomUUID();
        const order = {
            name: "translate_content" as const,
            body: {
                request: { uuid: translationUuid, reference: captioning.uuid, priority: captioning.priority },
                source_language: language,
                target_languages: targets,
                content: { type: "segments" as const, items: joined.segments },
            },
        };

        if (targets.length > 0) {
            try {
                await this.dispatcher.callApi(order);
            } catch (error) {
                const verdict = ServiceOutcomes.judge(process, error);

                if (verdict.action !== "fail") return verdict.outcome;

                await this.ledger.fail(captioningUuid, { reason_code: verdict.code, message: verdict.message, retryable: false });

                return { id: process.id, result: "skipped", reason: verdict.code };
            }
        }

        const done = await runTransaction(async () => {
            const moved = targets.length > 0
                ? await this.ledger.move(captioningUuid, [CaptioningStatus.TRANSCRIBING], CaptioningStatus.TRANSLATING, { language, translationUuid })
                : await activeClient().captioning.update({ where: { uuid: captioningUuid }, data: { language } });

            if (!moved) return false;

            await activeClient().track.createMany({
                data: [
                    { captioningUuid, language, kind: "original", status: TrackStatus.READY, content: SubtitleFormats.vtt(joined.segments), sha256: joined.first.sha256, model: joined.first.model },
                    ...targets.map((target) => ({ captioningUuid, language: target, kind: "translated" as const, status: TrackStatus.PENDING })),
                ],
                skipDuplicates: true,
            });
            await activeClient().resultPart.deleteMany({ where: { captioningUuid, origin: "transcription" } });
            await this.queue.enqueue(ProcessType.TRACK_PUBLICATION, { captioningUuid, language }, { priority: QUEUE_PRIORITY[captioning.priority] });

            if (targets.length > 0) await this.dispatcher.record(order, captioningUuid, captioning.priority);

            return true;
        });

        return done ? { id: process.id, result: "succeeded", reason: `${joined.segments.length} segments in ${language}, ${targets.length} languages asked` } : { id: process.id, result: "skipped", reason: "canceled meanwhile" };
    }
}

