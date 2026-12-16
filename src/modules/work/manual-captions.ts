import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Captioning } from "@prisma/client";
import DatabaseClock from "../../database/database-clock";
import { CaptioningLedger } from "../captionings/captioning-ledger";
import { ManualCaptionAnswers } from "../captionings/manual-caption-answers";
import { FileManagerClient } from "../clients/file-manager.client";
import { FileManagerOrders } from "./file-manager-orders";
import type { ManualCaptionAnswer } from "../../types/captionings/manual-caption.types";

/**
 * How long a job that waits for the answer of the file manager about the
 * caption a person wrote waits before it looks again, in milliseconds. The
 * answer wakes the job when it arrives; this only covers an answer that
 * arrived while the job was looking. It looked every two seconds before, and
 * a thousand captionings waiting at once then filled the lane of the starts
 * with looks that found nothing.
 */
export const MANUAL_CAPTION_LOOK_MS = 15_000;

/**
 * Finds the caption a person wrote in the language of the speech of a file,
 * so that the captioning translates from it instead of from a transcription
 * and writes no automatic track in that language
 * (`EXISTING_MANUAL_CAPTIONS=use`). Through the API of the file manager the
 * answer is immediate. By the bus it sends `read_attachment` once and waits
 * for `attachment_read` or `attachment_read_refused`; when neither arrives in
 * `MANUAL_CAPTION_WAIT_SECONDS` the captioning goes on as if there were none,
 * so that a lost answer never holds it.
 */
@Injectable()
export class ManualCaptions {
    /** Whether captions written by people are looked for at all. */
    public readonly enabled: boolean;

    private readonly byBus: boolean;

    private readonly waitMs: number;

    public constructor(
        config: ConfigService,
        private readonly answers: ManualCaptionAnswers,
        private readonly files: FileManagerClient,
        private readonly fileManager: FileManagerOrders,
        private readonly ledger: CaptioningLedger,
    ) {
        this.enabled = config.getOrThrow<string>("EXISTING_MANUAL_CAPTIONS") === "use";
        this.byBus = config.getOrThrow<string>("FILE_MANAGER_TRANSPORT") === "bus";
        this.waitMs = config.getOrThrow<number>("MANUAL_CAPTION_WAIT_SECONDS") * 1000;
    }

    /**
     * What is already known for a captioning, without asking anyone.
     *
     * @param captioningUuid - The captioning.
     * @returns The answer, or `null` when nothing is known or captions of people are not looked for.
     */
    public async known(captioningUuid: string): Promise<ManualCaptionAnswer | null> {
        return this.enabled ? await this.answers.of(captioningUuid) : null;
    }

    /**
     * Finds the caption of a person in a language for a captioning.
     *
     * @param captioning - The captioning.
     * @param language - The language of the speech.
     * @returns The answer, or `waiting` while the file manager has not answered the order.
     * @throws ServiceError when the API of the file manager fails.
     */
    public async find(captioning: Captioning, language: string): Promise<ManualCaptionAnswer | "waiting"> {
        if (!this.enabled) return { found: false, reason: "ignored" };

        const known = await this.answers.of(captioning.uuid);

        if (known) return known;
        if (!this.byBus) return await this.answers.keep(captioning.uuid, ManualCaptionAnswers.from(await this.files.manualCaption(captioning.fileUuid, language)));

        if (!captioning.manualCaptionAskedAt) {
            await this.ledger.manualCaptionAsked(captioning.uuid, async () => await this.fileManager.askManualCaption(captioning.uuid, captioning.fileUuid, language));

            return "waiting";
        }

        if ((await DatabaseClock.now()).getTime() - captioning.manualCaptionAskedAt.getTime() < this.waitMs) return "waiting";

        return await this.answers.keep(captioning.uuid, { found: false, reason: "no_answer" });
    }
}
