import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { TrackStatus, type ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { CaptioningLedger, WORKING_STATUSES } from "../captionings/captioning-ledger";
import Failures from "../captionings/failures";
import { FileManagerClient } from "../clients/file-manager.client";
import { ServiceError } from "../clients/service.error";
import { EventTooLargeError } from "../events/event-too-large.error";
import { FileManagerOrders } from "./file-manager-orders";
import TrackNaming from "../tracks/track-naming";
import { ServiceOutcomes } from "./service-outcomes";
import type { TrackJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/**
 * `TRACK_PUBLICATION`: stores one ready track as a caption attachment of the
 * file, named by `CAPTION_KEY_TEMPLATE` and `CAPTION_LABEL_TEMPLATE`, with a
 * condition: it is written only if it does not exist, or if the one there was
 * generated and has not changed since it was read. A caption put there by a
 * person is never replaced. Once stored, its content is forgotten and only its
 * fingerprint stays; the captioning closes when it was the last track.
 *
 * With `FILE_MANAGER_TRANSPORT=bus` the job sends `store_attachment` and the
 * track is `storing` until the file manager answers; the order is written only
 * while the captioning is in progress, in the transaction that checks it. A
 * store that changed under it is tried again, through the API as by the bus;
 * a file that no longer exists fails the captioning, a caption the file
 * manager does not accept fails the track. A caption whose order would be
 * larger than `EVENT_MAX_BYTES` fails its track with
 * `publication_caption_too_large`: sending it again gives the same size.
 */
@Injectable()
export class TrackPublicationRunner implements ProcessRunner {
    private readonly keyTemplate: string;

    private readonly labelTemplate: string;

    private readonly fileManagerByBus: boolean;

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
        private readonly files: FileManagerClient,
        private readonly ledger: CaptioningLedger,
        private readonly fileManager: FileManagerOrders,
        private readonly outcomes: ServiceOutcomes,
    ) {
        this.keyTemplate = config.getOrThrow<string>("CAPTION_KEY_TEMPLATE");
        this.labelTemplate = config.getOrThrow<string>("CAPTION_LABEL_TEMPLATE");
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

        if (!captioning || !WORKING_STATUSES.includes(captioning.status)) return { id: process.id, result: "skipped", reason: "the captioning is no longer in progress" };
        if (!track || (track.status !== TrackStatus.READY && track.status !== TrackStatus.STORING) || !track.content) return { id: process.id, result: "succeeded", reason: "nothing to store" };

        const key = TrackNaming.key(language, this.keyTemplate);
        const label = TrackNaming.label(language, this.labelTemplate);

        if (this.fileManagerByBus) {
            let sent: boolean;

            try {
                sent = await this.ledger.trackStoring(captioningUuid, language, async (current, storing) => {
                    await this.fileManager.storeCaption(current.uuid, current.fileUuid, { key, label, language, content: storing.content ?? "" });
                });
            } catch (error) {
                if (!(error instanceof EventTooLargeError)) throw error;

                const failure = Failures.of("publication", "caption_too_large", `The caption takes ${error.size} bytes in store_attachment, over EVENT_MAX_BYTES (${error.limit}); it cannot be sent by the bus.`, false);

                await this.ledger.trackFailed(captioningUuid, language, failure);

                return { id: process.id, result: "skipped", reason: failure.reason_code };
            }

            return sent ? { id: process.id, result: "succeeded", reason: `${key} sent to the file manager` } : { id: process.id, result: "skipped", reason: "the captioning ended meanwhile" };
        }

        let kept: boolean;

        try {
            const existing = await this.files.attachment(captioning.fileUuid, "caption", key);

            kept = existing?.origin === "manual";

            if (!kept) {
                await this.files.putAttachment(captioning.fileUuid, "caption", key, { label, language, origin: "generated", media_type: "text/vtt", content: track.content }, existing?.etag ?? null);
            }
        } catch (error) {
            if (error instanceof ServiceError && error.kind === "conflict") return { id: process.id, result: "retry", reason: "the caption changed while it was stored", error, newDetails: { ...process.details as unknown as TrackJobDetails, failureCode: Failures.of("publication", "retries_exhausted", "").reason_code } };

            const verdict = await this.outcomes.judge(process, error, "publication");

            if (verdict.action !== "fail") return verdict.outcome;

            if (verdict.failure.reason_code === "publication_file_not_found") await this.ledger.fail(captioningUuid, verdict.failure);
            else await this.ledger.trackFailed(captioningUuid, language, verdict.failure);

            return { id: process.id, result: "skipped", reason: verdict.failure.reason_code };
        }

        await this.ledger.trackPublished(captioningUuid, language, key, kept);

        return { id: process.id, result: "succeeded", reason: kept ? `${key} kept: it was put there by a person` : `${key} stored` };
    }
}
