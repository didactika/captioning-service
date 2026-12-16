import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { activeClient, runTransaction } from "../../database/transaction-context";
import CaptionChoice from "../tracks/caption-choice";
import SubtitleFormats from "../tracks/subtitle-formats";
import type { CaptionContent, ManualCaptionAnswer } from "../../types/captionings/manual-caption.types";

/**
 * Keeps, for each captioning, what is known of the caption a person wrote in
 * the language of the speech: once per captioning, so that the file manager is
 * asked once and the first answer stands, whether it came from the file
 * manager, from the list of attachments of `file_available` or from waiting
 * too long. It is kept with the parts of the results and forgotten with them.
 */
@Injectable()
export class ManualCaptionAnswers {
    /** The origin under which the answer is kept among the result parts. */
    public static readonly ORIGIN = "manual_caption";

    public constructor(private readonly prisma: PrismaService) {}

    /**
     * Turns the content of a caption into an answer: found when it has at least one cue with text.
     *
     * @param caption - The caption read, or `null` when the file has none.
     * @returns The answer.
     */
    public static from(caption: CaptionContent | null): ManualCaptionAnswer {
        if (!caption) return { found: false, reason: "none" };

        const segments = SubtitleFormats.parse(caption.content);

        return segments.length > 0 ? { found: true, key: caption.key, language: caption.language, segments } : { found: false, reason: "empty" };
    }

    /**
     * Whether a caption found is in the language of the speech, or in a regional variant of it.
     *
     * @param answer - The answer.
     * @param language - The language of the speech.
     * @returns Whether it is.
     */
    public static isIn(answer: ManualCaptionAnswer | null, language: string): answer is Extract<ManualCaptionAnswer, { found: true }> {
        return answer !== null && answer.found && CaptionChoice.manualIn([{ kind: "caption", key: answer.key, language: answer.language, origin: "manual" }], language) !== null;
    }

    /**
     * What is known for a captioning.
     *
     * @param captioningUuid - The captioning.
     * @returns The answer, or `null` when nothing is known yet.
     */
    public async of(captioningUuid: string): Promise<ManualCaptionAnswer | null> {
        const part = await activeClient(this.prisma).resultPart.findUnique({ where: { captioningUuid_origin_index: { captioningUuid, origin: ManualCaptionAnswers.ORIGIN, index: 0 } } });

        return part ? part.payload as unknown as ManualCaptionAnswer : null;
    }

    /**
     * Keeps the answer of a captioning, unless one is already kept.
     *
     * @param captioningUuid - The captioning.
     * @param answer - The answer.
     * @returns The answer that stands: this one, or the one kept before.
     */
    public async keep(captioningUuid: string, answer: ManualCaptionAnswer): Promise<ManualCaptionAnswer> {
        return await runTransaction(async () => {
            await activeClient().resultPart.createMany({
                data: [{ captioningUuid, origin: ManualCaptionAnswers.ORIGIN, index: 0, count: 1, payload: answer as unknown as Prisma.InputJsonValue }],
                skipDuplicates: true,
            });

            const kept = await activeClient().resultPart.findUniqueOrThrow({ where: { captioningUuid_origin_index: { captioningUuid, origin: ManualCaptionAnswers.ORIGIN, index: 0 } } });

            return kept.payload as unknown as ManualCaptionAnswer;
        });
    }
}
