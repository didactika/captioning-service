import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { CaptioningLedger, TRANSCRIPTION_STATUSES } from "../captionings/captioning-ledger";
import { FileManagerClient } from "../clients/file-manager.client";
import { Dispatcher } from "./dispatcher";
import { FileManagerOrders } from "./file-manager-orders";
import ServiceOutcomes from "./service-outcomes";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/**
 * `MEDIA_PROVISION`: the transcription service reached the turn of a
 * captioning ordered without the address of its medium (`media_requested`).
 * Gets a read grant of `MEDIA_GRANT_SECONDS` for the lightest rendition of the
 * file with audio, now that it will be read, and gives its address with
 * `provide_media`. Through the API of the file manager it does both at once;
 * by the bus it first sends `issue_read_grant` and ends, and the answer
 * `read_grant_issued` queues this job again with the grant.
 *
 * Only a few captionings are asked for their medium at once (as many as the
 * transcription service can work on), so only a few short-lived grants are
 * ever open, however many captionings are queued.
 */
@Injectable()
export class MediaProvisionRunner implements ProcessRunner {
    private readonly grantSeconds: number;

    private readonly fileManagerByBus: boolean;

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
        private readonly files: FileManagerClient,
        private readonly ledger: CaptioningLedger,
        private readonly dispatcher: Dispatcher,
        private readonly fileManager: FileManagerOrders,
    ) {
        this.grantSeconds = config.getOrThrow<number>("MEDIA_GRANT_SECONDS");
        this.fileManagerByBus = config.getOrThrow<string>("FILE_MANAGER_TRANSPORT") === "bus";
    }

    /**
     * Runs the job.
     *
     * @param process - The job.
     * @returns How it went.
     */
    public async run(process: ProcessQueue): Promise<ProcessOutcome> {
        const { captioningUuid, grant } = process.details as unknown as CaptioningJobDetails;
        const captioning = await this.prisma.captioning.findUnique({ where: { uuid: captioningUuid } });

        if (!captioning || !TRANSCRIPTION_STATUSES.includes(captioning.status) || !captioning.transcriptionUuid) {
            return { id: process.id, result: "skipped", reason: `the captioning is ${captioning?.status.toLowerCase() ?? "gone"}` };
        }

        const transcriptionUuid = captioning.transcriptionUuid;

        if (grant) {
            await runTransaction(async () => {
                await activeClient().captioning.update({ where: { uuid: captioningUuid }, data: { rendition: grant.rendition } });
                await this.dispatcher.provideMedia(transcriptionUuid, grant.url);
            });

            return { id: process.id, result: "succeeded", reason: "medium given to the transcription service" };
        }

        if (this.fileManagerByBus) {
            await runTransaction(async () => await this.fileManager.askGrant(captioning.uuid, captioning.fileUuid, captioning.rendition ?? "audio"));

            return { id: process.id, result: "succeeded", reason: "read grant asked to the file manager" };
        }

        try {
            let library = { libraryProvider: captioning.libraryProvider, libraryExternalId: captioning.libraryExternalId, fileName: captioning.fileName };

            if (!library.libraryProvider) {
                const file = await this.files.file(captioning.fileUuid);

                library = { libraryProvider: file.library.provider, libraryExternalId: file.library.external_id, fileName: file.name };
            }

            const issued = await this.files.grant(captioning.fileUuid, captioning.rendition ?? "audio", this.grantSeconds);

            await runTransaction(async () => {
                await activeClient().captioning.update({ where: { uuid: captioningUuid }, data: { rendition: issued.rendition, ...library } });
                await this.dispatcher.provideMedia(transcriptionUuid, issued.url);
            });

            return { id: process.id, result: "succeeded", reason: "medium given to the transcription service" };
        } catch (error) {
            const verdict = ServiceOutcomes.judge(process, error);

            if (verdict.action !== "fail") return verdict.outcome;

            await this.ledger.fail(captioning.uuid, { reason_code: verdict.code, message: verdict.message, retryable: false });

            return { id: process.id, result: "skipped", reason: `the captioning failed: ${verdict.code}` };
        }
    }
}
