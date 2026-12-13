import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CaptioningStatus, TrackStatus, type ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { runTransaction } from "../../database/transaction-context";
import { CaptioningLedger } from "../captionings/captioning-ledger";
import { FileManagerClient } from "../clients/file-manager.client";
import { ServiceError } from "../clients/service.error";
import { TrackLedger } from "../captionings/track-ledger";
import { FileManagerOrders } from "./file-manager-orders";
import TrackNaming from "../tracks/track-naming";
import ServiceOutcomes from "./service-outcomes";
import type { TrackJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/**
 * `TRACK_PUBLICATION`: stores one ready track as a caption attachment of the
 * file (`<language><CAPTION_KEY_SUFFIX>`), with a condition: it is written only
 * if it does not exist, or if the one there was generated and has not changed
 * since it was read. A track put there by a person is kept, unless
 * `REPLACE_MANUAL_CAPTIONS` is on. Once stored, its content is forgotten and
 * only its fingerprint stays; the captioning closes when it was the last track.
 * With `FILE_MANAGER_TRANSPORT=bus` the job sends `store_attachment`, the
 * file manager applies the same rule, and its answer ends the track.
 */
@Injectable()
export class TrackPublicationRunner implements ProcessRunner {
    private readonly keySuffix: string;

    private readonly labelSuffix: string;

    private readonly replaceManual: boolean;

    private readonly fileManagerByBus: boolean;

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
        private readonly files: FileManagerClient,
        private readonly ledger: CaptioningLedger,
        private readonly tracks: TrackLedger,
        private readonly fileManager: FileManagerOrders,
    ) {
        this.keySuffix = config.getOrThrow<string>("CAPTION_KEY_SUFFIX");
        this.labelSuffix = config.getOrThrow<string>("CAPTION_LABEL_SUFFIX");
        this.replaceManual = config.getOrThrow<boolean>("REPLACE_MANUAL_CAPTIONS");
        this.fileManagerByBus = config.getOrThrow<string>("FILE_MANAGER_TRANSPORT") === "bus";
    }

    /**
     * Runs the job.
     *
     * @param process - The job.
     * @returns How it went.
     */
    public async run(process: ProcessQueue): Promise<ProcessOutcome> {
        const { captioningUuid, language } = process.details as unknown as TrackJobDetails;
        const [captioning, track] = await Promise.all([
            this.prisma.captioning.findUnique({ where: { uuid: captioningUuid } }),
            this.prisma.track.findUnique({ where: { captioningUuid_language: { captioningUuid, language } } }),
        ]);

        if (!captioning || (captioning.status !== CaptioningStatus.TRANSCRIBING && captioning.status !== CaptioningStatus.TRANSLATING)) return { id: process.id, result: "skipped", reason: "the captioning is no longer in progress" };
        if (!track || track.status !== TrackStatus.READY || !track.content) return { id: process.id, result: "succeeded", reason: "nothing to store" };

        const key = TrackNaming.key(language, this.keySuffix);

        if (this.fileManagerByBus) {
            const caption = { key, label: TrackNaming.label(language, this.labelSuffix), language, content: track.content };

            await runTransaction(async () => await this.fileManager.storeCaption(captioningUuid, captioning.fileUuid, caption, this.replaceManual));

            return { id: process.id, result: "succeeded", reason: `${key} sent to the file manager` };
        }

        let kept: boolean;

        try {
            const existing = await this.files.attachment(captioning.fileUuid, "caption", key);

            kept = existing?.origin === "manual" && !this.replaceManual;

            if (!kept) {
                await this.files.putAttachment(captioning.fileUuid, "caption", key, {
                    label: TrackNaming.label(language, this.labelSuffix),
                    language,
                    origin: "generated",
                    media_type: "text/vtt",
                    content: track.content,
                }, existing?.etag ?? null);
            }
        } catch (error) {
            if (error instanceof ServiceError && error.kind === "conflict") return { id: process.id, result: "retry", reason: "the caption changed while it was stored", error };

            const verdict = ServiceOutcomes.judge(process, error);

            if (verdict.action !== "fail") return verdict.outcome;

            await this.ledger.fail(captioningUuid, { reason_code: verdict.code, message: verdict.message, retryable: true });

            return { id: process.id, result: "skipped", reason: verdict.code };
        }

        await this.tracks.published(captioning, language, key, kept);

        return { id: process.id, result: "succeeded", reason: kept ? `${key} kept: it was put there by a person` : `${key} stored` };
    }
}
