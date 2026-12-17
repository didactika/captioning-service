import { Injectable } from "@nestjs/common";
import { TrackKind, TrackStatus, type ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { CaptioningLedger, TRANSLATION_STATUSES } from "../captionings/captioning-ledger";
import Failures from "../captionings/failures";
import { EventTooLargeError } from "../events/event-too-large.error";
import SubtitleFormats from "../tracks/subtitle-formats";
import { Dispatcher } from "./dispatcher";
import { ServiceOutcomes } from "./service-outcomes";
import type { TrackJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/**
 * `RETRANSLATION`: sends one failed language asked for again to the
 * translation service, translated from the text of the original language,
 * which is kept for that, with the `request.uuid` the retry wrote on the
 * language. A job that runs again sends the same `request.uuid`, which the
 * translation service takes once: a retry never translates twice. The rest
 * goes as for the first translation: its events, or its poll, bring the
 * result, and the language is stored, or held, like any other. A text whose
 * order would be larger than `EVENT_MAX_BYTES` fails the language with
 * `translation_content_too_large`.
 */
@Injectable()
export class RetranslationRunner implements ProcessRunner {
    public constructor(
        private readonly prisma: PrismaService,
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
        const { captioningUuid, language } = process.details as unknown as TrackJobDetails;
        const captioning = await this.prisma.captioning.findUnique({ where: { uuid: captioningUuid }, include: { tracks: true } });
        const track = captioning?.tracks.find((one) => one.language === language);
        const original = captioning?.tracks.find((one) => one.kind === TrackKind.original);

        if (!captioning || !TRANSLATION_STATUSES.includes(captioning.status)) return { id: process.id, result: "skipped", reason: "the captioning is no longer translating" };
        if (!track?.translationUuid || track.status !== TrackStatus.PENDING) return { id: process.id, result: "skipped", reason: "the language no longer waits for its translation" };

        if (!original?.content) {
            await this.ledger.trackFailed(captioningUuid, language, Failures.of("translation", "source_not_kept", "The text of the speech is no longer kept: it cannot be translated again.", false));

            return { id: process.id, result: "skipped", reason: "translation_source_not_kept" };
        }

        const order: Parameters<Dispatcher["record"]>[0] = {
            name: "translate_content",
            body: {
                request: { uuid: track.translationUuid, reference: captioning.uuid, priority: captioning.priority },
                source_language: original.language,
                target_languages: [language],
                content: { type: "segments", items: SubtitleFormats.parse(original.content) },
            },
        };

        try {
            await this.dispatcher.callApi(order);
        } catch (error) {
            const verdict = await this.outcomes.judge(process, error, "translation");

            if (verdict.action !== "fail") return verdict.outcome;

            await this.ledger.trackFailed(captioningUuid, language, verdict.failure);

            return { id: process.id, result: "skipped", reason: verdict.failure.reason_code };
        }

        let tooLarge: EventTooLargeError | null = null;
        const sent = await this.ledger.retranslationSent(captioningUuid, language, async (current) => {
            try {
                await this.dispatcher.record(order, current.uuid, current.priority);
            } catch (error) {
                if (!(error instanceof EventTooLargeError)) throw error;

                tooLarge = error;
            }
        });

        if (tooLarge !== null) {
            const { size, limit } = tooLarge as EventTooLargeError;

            await this.ledger.trackFailed(captioningUuid, language, Failures.of("translation", "content_too_large", `The text to translate takes ${size} bytes in translate_content, over EVENT_MAX_BYTES (${limit}); it cannot be sent by the bus.`, false));

            return { id: process.id, result: "skipped", reason: "translation_content_too_large" };
        }

        if (!sent) {
            await this.ledger.dispatchAbandoned(captioningUuid, { translationUuid: track.translationUuid });

            return { id: process.id, result: "skipped", reason: "the language no longer waits for its translation" };
        }

        return { id: process.id, result: "succeeded", reason: `${language} asked again from ${original.language} as ${track.translationUuid}` };
    }
}
