import { Injectable } from "@nestjs/common";
import { CaptioningStatus, ProcessType, TrackStatus, type ProcessQueue } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../../database/prisma.service";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { CaptioningLedger, TRANSCRIPTION_STATUSES } from "../captionings/captioning-ledger";
import { QUEUE_PRIORITY } from "../captionings/captionings.service";
import { ManualCaptionAnswers } from "../captionings/manual-caption-answers";
import { TrackLedger } from "../captionings/track-ledger";
import { ProcessQueueService } from "../queue/process-queue.service";
import SegmentFingerprint from "../tracks/segment-fingerprint";
import SubtitleFormats from "../tracks/subtitle-formats";
import { Dispatcher } from "./dispatcher";
import { ManualCaptions } from "./manual-captions";
import ServiceOutcomes from "./service-outcomes";
import type { SegmentBody } from "../../types/events/event.types";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";
import type { KeptPart, SpeechText } from "../../types/work/transcript-ready.types";

/**
 * `TRANSCRIPT_READY`: once every part of the transcription arrived, joins them
 * and checks their fingerprint, writes the original track as WebVTT in the
 * language of the speech, and sends `translate_content` at once for the target
 * languages other than that one: the queue of the work is the translation
 * service's. The captioning moves to `translation_requested`. A medium without speech completes the
 * captioning with no tracks.
 *
 * With `EXISTING_MANUAL_CAPTIONS=use`, when the file has a caption a person
 * wrote in the language of the speech, that caption is the text translated
 * from: the original track ends `kept` under the key of that caption, and no
 * automatic track is written in that language. The caption is looked for here
 * once the transcription told the language, or was found by `CAPTIONING_START`
 * when the request told it, in which case nothing was transcribed.
 */
/** The statuses of a captioning whose transcript may be read: still with the transcription service, or transcribed. */
const TRANSCRIBED_STATUSES: readonly CaptioningStatus[] = [...TRANSCRIPTION_STATUSES, CaptioningStatus.TRANSCRIBED];

@Injectable()
export class TranscriptReadyRunner implements ProcessRunner {
    public constructor(
        private readonly prisma: PrismaService,
        private readonly ledger: CaptioningLedger,
        private readonly queue: ProcessQueueService,
        private readonly dispatcher: Dispatcher,
        private readonly manual: ManualCaptions,
        private readonly tracks: TrackLedger,
    ) {}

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

        const found = captioning?.status === CaptioningStatus.WAITING && captioning.sourceLanguage ? await this.manual.known(captioningUuid) : null;
        const untranscribed = captioning?.sourceLanguage && ManualCaptionAnswers.isIn(found, captioning.sourceLanguage) ? found : null;

        if (!captioning || (!TRANSCRIBED_STATUSES.includes(captioning.status) && !untranscribed)) return { id: process.id, result: "skipped", reason: "the captioning is no longer transcribing" };

        let text: SpeechText;

        if (untranscribed) {
            text = { language: captioning.sourceLanguage!, segments: untranscribed.segments, captionKey: untranscribed.key, sha256: null, model: null };
        } else {
            const joined = TranscriptReadyRunner.join(await this.prisma.resultPart.findMany({ where: { captioningUuid, origin: "transcription" } }));

            if (!joined) {
                await this.ledger.fail(captioningUuid, { reason_code: "result_mismatch", message: "The parts of the transcription do not match its fingerprint.", retryable: true });

                return { id: process.id, result: "skipped", reason: "result_mismatch" };
            }

            if (joined.segments.length === 0) {
                await this.ledger.completeWithoutSpeech(captioningUuid);

                return { id: process.id, result: "succeeded", reason: "no speech" };
            }

            const spoken = joined.first.language ?? captioning.language ?? captioning.sourceLanguage ?? "und";
            let caption: Awaited<ReturnType<ManualCaptions["find"]>>;

            try {
                caption = await this.manual.find(captioning, spoken);
            } catch (error) {
                const verdict = ServiceOutcomes.judge(process, error);

                if (verdict.action !== "fail") return verdict.outcome;

                await this.ledger.fail(captioningUuid, { reason_code: verdict.code, message: verdict.message, retryable: false });

                return { id: process.id, result: "skipped", reason: verdict.code };
            }

            if (caption === "waiting") return { id: process.id, result: "notYet", reason: "waiting for the caption of a person from the file manager", retryAfterMs: 2000 };

            text = ManualCaptionAnswers.isIn(caption, spoken)
                ? { language: spoken, segments: caption.segments, captionKey: caption.key, sha256: null, model: null }
                : { language: spoken, segments: joined.segments, captionKey: null, sha256: joined.first.sha256, model: joined.first.model };
        }

        const { language } = text;
        const targets = (captioning.targets as unknown as string[]).filter((target) => target !== language);

        const translationUuid = randomUUID();
        const order = {
            name: "translate_content" as const,
            body: {
                request: { uuid: translationUuid, reference: captioning.uuid, priority: captioning.priority },
                source_language: language,
                target_languages: targets,
                content: { type: "segments" as const, items: text.segments },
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
            const moved = targets.length > 0 || untranscribed
                ? await this.ledger.move(captioningUuid, [captioning.status], targets.length > 0 ? CaptioningStatus.TRANSLATION_REQUESTED : CaptioningStatus.TRANSCRIBED, {
                    language,
                    ...(targets.length > 0 ? { translationUuid } : {}),
                    ...(untranscribed ? { startedAt: captioning.startedAt ?? new Date() } : {}),
                }, text.captionKey ? "manual_caption" : undefined)
                : await activeClient().captioning.update({ where: { uuid: captioningUuid }, data: { language } });

            if (!moved) return false;

            await activeClient().track.createMany({
                data: [
                    text.captionKey
                        ? { captioningUuid, language, kind: "original", status: TrackStatus.READY }
                        : { captioningUuid, language, kind: "original", status: TrackStatus.READY, content: SubtitleFormats.vtt(text.segments), sha256: text.sha256, model: text.model },
                    ...targets.map((target) => ({ captioningUuid, language: target, kind: "translated" as const, status: TrackStatus.PENDING })),
                ],
                skipDuplicates: true,
            });
            await activeClient().resultPart.deleteMany({ where: { captioningUuid, origin: "transcription" } });

            if (targets.length > 0) await this.dispatcher.record(order, captioningUuid, captioning.priority);

            if (text.captionKey) await this.tracks.published(moved, language, text.captionKey, true);
            else await this.queue.enqueue(ProcessType.TRACK_PUBLICATION, { captioningUuid, language }, { priority: QUEUE_PRIORITY[captioning.priority] });

            return true;
        });

        return done ? { id: process.id, result: "succeeded", reason: `${text.segments.length} segments in ${language}${text.captionKey ? ` from the caption ${text.captionKey} a person wrote` : ""}, ${targets.length} languages asked` } : { id: process.id, result: "skipped", reason: "canceled meanwhile" };
    }
}

