import { Injectable } from "@nestjs/common";
import { CaptioningStatus, type Captioning, type ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { CaptioningLedger, TRANSCRIPTION_STATUSES } from "../captionings/captioning-ledger";
import Failures from "../captionings/failures";
import { ManualCaptionAnswers } from "../captionings/manual-caption-answers";
import { EventTooLargeError } from "../events/event-too-large.error";
import SubtitleFormats from "../tracks/subtitle-formats";
import { Dispatcher } from "./dispatcher";
import { MANUAL_CAPTION_LOOK_MS, ManualCaptions } from "./manual-captions";
import { ResultParts } from "./result-parts";
import { ServiceOutcomes } from "./service-outcomes";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";
import type { ReviewEntry } from "../../types/captionings/review.types";
import type { SpeechText } from "../../types/work/transcript-ready.types";

/** The statuses of a captioning whose transcript may be read: still with the transcription service, or transcribed. */
const TRANSCRIBED_STATUSES: readonly CaptioningStatus[] = [...TRANSCRIPTION_STATUSES, CaptioningStatus.TRANSCRIBED];

/**
 * `TRANSCRIPT_READY`: once every part of the transcription arrived, joins them
 * a page at a time and checks their fingerprint, writes the original track as
 * WebVTT in the language of the speech, and sends `translate_content` at once
 * for the target languages other than that one: the queue of the work is the
 * translation service's. The captioning moves to `translation_requested`, or
 * to `publishing` when there is nothing to translate.
 *
 * With `EXISTING_MANUAL_CAPTIONS=use`, when the file has a caption a person
 * wrote in the language of the speech, that caption is the text translated
 * from: the original track ends `kept` under the key of that caption, and no
 * automatic track is written in that language; its text is kept on the
 * original language all the same, since a translation asked for again is
 * translated from it. The caption is looked for here
 * once the transcription told the language, or was found by `CAPTIONING_START`
 * when the request told it, in which case nothing was transcribed. It is
 * looked for before deciding that a medium without speech has nothing to
 * caption: only a medium without speech and without such a caption completes
 * with no tracks.
 *
 * What the transcription reported for review (`transcript.review`, the same
 * in every part) is kept with the times it told and the language of the
 * speech; when it is not empty, the original track is held instead of stored,
 * and so is every translation of the text, until a review decides. A
 * transcript whose every word was left out for review is not taken for a
 * medium without speech: its empty original track is held, and nothing is
 * sent to translate.
 *
 * Through the API of the translation service the `request.uuid` is written
 * before the call, derived from the captioning, as for the transcription. A
 * text whose order would be larger than `EVENT_MAX_BYTES` is not sent: its
 * translated tracks fail with `translation_content_too_large` in the same
 * transaction, and the original track is stored all the same.
 */
@Injectable()
export class TranscriptReadyRunner implements ProcessRunner {
    public constructor(
        private readonly prisma: PrismaService,
        private readonly ledger: CaptioningLedger,
        private readonly dispatcher: Dispatcher,
        private readonly manual: ManualCaptions,
        private readonly parts: ResultParts,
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

        const found = captioning?.status === CaptioningStatus.WAITING && captioning.sourceLanguage ? await this.manual.known(captioningUuid) : null;
        const untranscribed = captioning?.sourceLanguage && ManualCaptionAnswers.isIn(found, captioning.sourceLanguage) ? found : null;

        if (!captioning || (!TRANSCRIBED_STATUSES.includes(captioning.status) && !untranscribed)) return { id: process.id, result: "skipped", reason: "the captioning is no longer transcribing" };

        let text: SpeechText;

        if (untranscribed) {
            text = { language: captioning.sourceLanguage!, segments: untranscribed.segments, captionKey: untranscribed.key, sha256: null, model: null, review: [] };
        } else {
            const joined = await this.parts.join(captioningUuid, "transcription");

            if (!joined) {
                await this.ledger.fail(captioningUuid, Failures.of("transcription", "result_mismatch", "The parts of the transcription do not match its fingerprint."));

                return { id: process.id, result: "skipped", reason: "transcription_result_mismatch" };
            }

            const spoken = joined.first.language ?? captioning.language ?? captioning.sourceLanguage ?? "und";
            let caption: Awaited<ReturnType<ManualCaptions["find"]>>;

            try {
                caption = await this.manual.find(captioning, spoken);
            } catch (error) {
                return await this.handle(process, captioningUuid, error);
            }

            if (caption === "waiting") return { id: process.id, result: "notYet", reason: "waiting for the caption of a person from the file manager", retryAfterMs: MANUAL_CAPTION_LOOK_MS };

            if (ManualCaptionAnswers.isIn(caption, spoken)) {
                text = { language: spoken, segments: caption.segments, captionKey: caption.key, sha256: null, model: null, review: [] };
            } else if (joined.segments.length === 0 && (joined.first.reviewRanges ?? []).length === 0) {
                await this.ledger.completedWithoutSpeech(captioningUuid, captioning.status);

                return { id: process.id, result: "succeeded", reason: "no speech" };
            } else {
                const review = (joined.first.reviewRanges ?? []).map((range): ReviewEntry => ({ stage: "transcription", language: spoken, start_ms: range.start_ms, end_ms: range.end_ms, reason: range.reason }));

                text = { language: spoken, segments: joined.segments, captionKey: null, sha256: joined.first.sha256, model: joined.first.model, review };
            }
        }

        return await this.send(process, captioning, text);
    }

    private async send(process: ProcessQueue, captioning: Captioning, text: SpeechText): Promise<ProcessOutcome> {
        const { language } = text;
        const targets = text.segments.length === 0 ? [] : (captioning.targets as unknown as string[]).filter((target) => target !== language);
        let order: Parameters<Dispatcher["record"]>[0] | null = null;

        if (targets.length > 0) {
            const translationUuid = await this.ledger.translationDispatching(captioning.uuid, captioning.status);

            if (!translationUuid) return { id: process.id, result: "skipped", reason: "the captioning ended meanwhile" };

            order = {
                name: "translate_content",
                body: {
                    request: { uuid: translationUuid, reference: captioning.uuid, priority: captioning.priority },
                    source_language: language,
                    target_languages: targets,
                    content: { type: "segments", items: text.segments },
                },
            };

            try {
                await this.dispatcher.callApi(order);
            } catch (error) {
                return await this.handle(process, captioning.uuid, error);
            }
        }

        const moved = await this.ledger.transcribed(captioning.uuid, {
            from: captioning.status,
            language,
            original: { content: SubtitleFormats.vtt(text.segments), sha256: text.sha256, model: text.model },
            captionKey: text.captionKey,
            targets,
            review: text.review,
            ...(text.captionKey ? { reason: "manual_caption" } : {}),
        }, async (current) => {
            if (!order) return;

            try {
                await this.dispatcher.record(order, current.uuid, current.priority);
            } catch (error) {
                if (!(error instanceof EventTooLargeError)) throw error;

                await this.ledger.translationFailed(order.body.request.uuid, null, Failures.of("translation", "content_too_large", `The text to translate takes ${error.size} bytes in translate_content, over EVENT_MAX_BYTES (${error.limit}); it cannot be sent by the bus.`, false));
            }
        });

        if (!moved) {
            if (order) await this.ledger.dispatchAbandoned(captioning.uuid, { translationUuid: order.body.request.uuid });

            return { id: process.id, result: "skipped", reason: "canceled meanwhile" };
        }

        return { id: process.id, result: "succeeded", reason: `${text.segments.length} segments in ${language}${text.captionKey ? ` from the caption ${text.captionKey} a person wrote` : ""}, ${targets.length} languages asked` };
    }

    private async handle(process: ProcessQueue, captioningUuid: string, error: unknown): Promise<ProcessOutcome> {
        const verdict = await this.outcomes.judge(process, error);

        if (verdict.action !== "fail") return verdict.outcome;

        await this.ledger.fail(captioningUuid, verdict.failure);

        return { id: process.id, result: "skipped", reason: verdict.failure.reason_code };
    }
}
