import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { CaptioningLedger, TRANSCRIPTION_STATUSES } from "../captionings/captioning-ledger";
import { FileManagerClient } from "../clients/file-manager.client";
import { GrantVault } from "../events/security/grant-vault";
import { Dispatcher } from "./dispatcher";
import { FileManagerOrders } from "./file-manager-orders";
import { ServiceOutcomes } from "./service-outcomes";
import type { MediaFacts } from "../../types/captionings/captioning-ledger.types";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";
import type { GrantJobDetails } from "../../types/work/remote-cleanup.types";

/**
 * `MEDIA_PROVISION`: the transcription service reached the turn of a
 * captioning ordered without the address of its medium (`media_requested`).
 * Gets a read grant of `MEDIA_GRANT_SECONDS` for the lightest rendition of the
 * file with audio, now that it will be read, and gives its address with
 * `provide_media`. Through the API of the file manager it does both at once;
 * by the bus it first sends `issue_read_grant` and ends, and the answer
 * `read_grant_issued` queues this job again with the grant. The order is
 * written only while the captioning still waits for it, in the transaction
 * that checks it, and the address of the grant is removed from the job once
 * it is done.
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
        private readonly outcomes: ServiceOutcomes,
        private readonly vault: GrantVault,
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
        return GrantVault.settled(process.details as unknown as CaptioningJobDetails, await this.provide(process));
    }

    private async provide(process: ProcessQueue): Promise<ProcessOutcome> {
        const { captioningUuid, grant } = process.details as unknown as GrantJobDetails;
        const captioning = await this.prisma.captioning.findUnique({ where: { uuid: captioningUuid } });

        if (!captioning || !TRANSCRIPTION_STATUSES.includes(captioning.status) || !captioning.transcriptionUuid) {
            return { id: process.id, result: "skipped", reason: `the captioning is ${captioning?.status.toLowerCase() ?? "gone"}` };
        }

        const url = grant ? this.vault.open(grant) : null;

        if (grant && url) return await this.hand(process, captioningUuid, { rendition: grant.rendition }, url);

        if (this.fileManagerByBus) {
            const asked = await this.ledger.grantAsked(captioningUuid, async () => await this.fileManager.askGrant(captioning.uuid, captioning.fileUuid, captioning.rendition ?? "audio"));

            return asked ? { id: process.id, result: "succeeded", reason: "read grant asked to the file manager" } : { id: process.id, result: "skipped", reason: "the captioning ended meanwhile" };
        }

        try {
            let media: MediaFacts = {};

            if (!captioning.libraryProvider) {
                const file = await this.files.file(captioning.fileUuid);

                media = { libraryProvider: file.library.provider, libraryExternalId: file.library.external_id, fileName: file.name };
            }

            const issued = await this.files.grant(captioning.fileUuid, captioning.rendition ?? "audio", this.grantSeconds);

            if (issued.uuid) await this.ledger.grantKept(captioningUuid, issued.uuid);

            return await this.hand(process, captioningUuid, { ...media, rendition: issued.rendition }, issued.url);
        } catch (error) {
            const verdict = await this.outcomes.judge(process, error);

            if (verdict.action !== "fail") return verdict.outcome;

            await this.ledger.fail(captioning.uuid, verdict.failure);

            return { id: process.id, result: "skipped", reason: `the captioning failed: ${verdict.failure.reason_code}` };
        }
    }

    private async hand(process: ProcessQueue, captioningUuid: string, media: MediaFacts, url: string): Promise<ProcessOutcome> {
        const handed = await this.ledger.mediaProvided(captioningUuid, media, async (transcriptionUuid) => await this.dispatcher.provideMedia(transcriptionUuid, url));

        return handed ? { id: process.id, result: "succeeded", reason: "medium given to the transcription service" } : { id: process.id, result: "skipped", reason: "the captioning ended meanwhile" };
    }
}
