import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CaptioningStatus, ProcessType, type Captioning, type ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { CaptioningLedger, QUEUE_PRIORITY } from "../captionings/captioning-ledger";
import Failures from "../captionings/failures";
import { FileManagerClient } from "../clients/file-manager.client";
import { GrantVault } from "../events/security/grant-vault";
import { ProcessQueueService } from "../queue/process-queue.service";
import { Dispatcher } from "./dispatcher";
import { FILE_WAIT_MS, FileAvailability } from "./file-availability";
import { FileManagerOrders } from "./file-manager-orders";
import { MANUAL_CAPTION_LOOK_MS, ManualCaptions } from "./manual-captions";
import { ServiceOutcomes } from "./service-outcomes";
import type { MediaFacts } from "../../types/captionings/captioning-ledger.types";
import type { FileCheck } from "../../types/files/file-mirror.types";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { TranscriptMode } from "../../types/captionings/review.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/**
 * `CAPTIONING_START`: sends the captioning to the transcription service at
 * once; the queue of the work is the transcription service's, never this
 * one's. The captioning moves to `transcription_requested`.
 *
 * By the bus, with `TRANSCRIPTION_MEDIA_ON_DEMAND` (the default), the order
 * goes without the address of the medium: the transcription service asks for
 * it with `media_requested` when its turn comes, and `MEDIA_PROVISION` gives
 * it then, with a read grant of `MEDIA_GRANT_SECONDS`. Otherwise it first gets
 * a read grant of the rendition `audio` of the file (the lightest one with
 * audio, which the file manager chooses, whatever a former grant read) and sends it
 * with the order: through the API of the file manager
 * (`FILE_MANAGER_TRANSPORT=api`) at once, by the bus with `issue_read_grant`,
 * whose answer `read_grant_issued` queues this job again with the grant. A
 * file without audio, or that no longer exists, fails the captioning.
 *
 * Through the API of the transcription service, the `request.uuid` is written
 * before the call and derived from the captioning, so that a job that runs
 * again sends the same one and no transcription is paid twice, and a
 * cancellation while the call is on its way knows what to cancel.
 *
 * Before anything is sent, the file must be available ({@link FileAvailability}):
 * while its content has not arrived (`pending_upload`) or its provider
 * prepares it (`processing`), the captioning waits for it, looking again every
 * thirty seconds, until its deadline; a file the file manager gave up
 * (`failed`) or whose upload closed empty (`expired`) fails the captioning
 * with `file_manager_file_failed` or `file_manager_file_expired`, and a file
 * deleted with `file_manager_file_deleted`.
 *
 * Then, when the request tells the language of the speech and
 * `EXISTING_MANUAL_CAPTIONS=use`, the caption a person wrote in that language
 * is looked for: when the file has one, nothing is transcribed and
 * `TRANSCRIPT_READY` is queued to translate from it.
 */
@Injectable()
export class StartRunner implements ProcessRunner {
    private readonly grantSeconds: number;

    private readonly fileManagerByBus: boolean;

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
        private readonly files: FileManagerClient,
        private readonly ledger: CaptioningLedger,
        private readonly dispatcher: Dispatcher,
        private readonly fileManager: FileManagerOrders,
        private readonly manual: ManualCaptions,
        private readonly queue: ProcessQueueService,
        private readonly outcomes: ServiceOutcomes,
        private readonly vault: GrantVault,
        private readonly availability: FileAvailability,
    ) {
        this.grantSeconds = config.getOrThrow<number>("MEDIA_GRANT_SECONDS");
        this.fileManagerByBus = config.getOrThrow<string>("FILE_MANAGER_TRANSPORT") === "bus";
    }

    /**
     * Runs the job. The address of a grant it carries is removed from it once it is done.
     *
     * @param process - The job.
     * @returns How it went.
     */
    public async run(process: ProcessQueue): Promise<ProcessOutcome> {
        return GrantVault.settled(process.details as unknown as CaptioningJobDetails, await this.start(process));
    }

    private async start(process: ProcessQueue): Promise<ProcessOutcome> {
        const { captioningUuid, grant } = process.details as unknown as CaptioningJobDetails;
        const captioning = await this.prisma.captioning.findUnique({ where: { uuid: captioningUuid } });

        if (!captioning || captioning.status !== CaptioningStatus.WAITING) return { id: process.id, result: "skipped", reason: `the captioning is ${captioning?.status.toLowerCase() ?? "gone"}` };

        let file: FileCheck = { status: null, failureReason: null, facts: {} };

        if (!grant) {
            try {
                file = await this.availability.check(captioning);
            } catch (error) {
                return await this.handle(process, captioning.uuid, error);
            }

            const unavailable = await this.unavailable(process, captioning, file);

            if (unavailable) return unavailable;
        }

        if (captioning.sourceLanguage && !grant) {
            let caption: Awaited<ReturnType<ManualCaptions["find"]>>;

            try {
                caption = await this.manual.find(captioning, captioning.sourceLanguage);
            } catch (error) {
                return await this.handle(process, captioning.uuid, error);
            }

            if (caption === "waiting") return { id: process.id, result: "notYet", reason: "waiting for the caption of a person from the file manager", retryAfterMs: MANUAL_CAPTION_LOOK_MS };

            if (caption.found) {
                const queued = await this.ledger.jobQueued(captioningUuid, [CaptioningStatus.WAITING], async () => {
                    await this.queue.enqueue(ProcessType.TRANSCRIPT_READY, { captioningUuid }, { priority: QUEUE_PRIORITY[captioning.priority] });
                });

                return queued ? { id: process.id, result: "succeeded", reason: `nothing to transcribe: a person wrote the caption ${caption.key}` } : { id: process.id, result: "skipped", reason: "the captioning ended meanwhile" };
            }
        }

        if (this.dispatcher.mediaOnDemand && !grant) return await this.send(process, captioning, file.facts);

        if (this.fileManagerByBus && !grant) {
            const asked = await this.ledger.grantAsked(captioningUuid, async () => await this.fileManager.askGrant(captioning.uuid, captioning.fileUuid));

            return asked ? { id: process.id, result: "succeeded", reason: "read grant asked to the file manager" } : { id: process.id, result: "skipped", reason: "the captioning ended meanwhile" };
        }

        let media: MediaFacts = grant ? { rendition: grant.rendition } : {};
        let url: string;

        try {
            if (grant) {
                const opened = this.vault.open(grant);

                if (!opened) return await this.send(process, captioning, {});

                url = opened;
            } else {
                if (!captioning.libraryProvider) media = { ...media, ...file.facts };

                const issued = await this.files.grant(captioning.fileUuid, this.grantSeconds);

                if (issued.uuid) await this.ledger.grantKept(captioningUuid, issued.uuid);

                url = issued.url;
                media = { ...media, rendition: issued.rendition };
            }
        } catch (error) {
            return await this.handle(process, captioning.uuid, error);
        }

        return await this.send(process, captioning, media, url);
    }

    /**
     * Sends `transcribe_media`, with the address of the medium or without it,
     * and moves the captioning to `transcription_requested`.
     *
     * @param process - The job.
     * @param captioning - The captioning, waiting.
     * @param media - What is known of the file and its medium.
     * @param url - The address of the medium, or nothing when it is given on demand.
     * @returns How it went.
     */
    private async send(process: ProcessQueue, captioning: Captioning, media: MediaFacts, url?: string): Promise<ProcessOutcome> {
        const transcriptionUuid = await this.ledger.transcriptionDispatching(captioning.uuid);

        if (!transcriptionUuid) return { id: process.id, result: "skipped", reason: "the captioning ended meanwhile" };

        const order = {
            name: "transcribe_media" as const,
            body: {
                request: { uuid: transcriptionUuid, reference: captioning.uuid, priority: captioning.priority },
                media: url ? { url } : {},
                options: {
                    languages: captioning.sourceLanguage ? [captioning.sourceLanguage] : [],
                    ...(captioning.transcriptMode ? { transcript_mode: captioning.transcriptMode as TranscriptMode } : {}),
                    ...(captioning.regionMaxSeconds !== null ? { region_max_seconds: captioning.regionMaxSeconds } : {}),
                },
            },
        };

        try {
            await this.dispatcher.callApi(order);
        } catch (error) {
            return await this.handle(process, captioning.uuid, error);
        }

        const sent = await this.ledger.transcriptionRequested(captioning.uuid, media, async (moved) => await this.dispatcher.record(order, moved.uuid, moved.priority));

        if (sent) return { id: process.id, result: "succeeded", reason: `transcription ${transcriptionUuid} asked` };

        await this.ledger.dispatchAbandoned(captioning.uuid, { transcriptionUuid });

        return { id: process.id, result: "skipped", reason: "the captioning ended while the transcription was asked" };
    }

    /**
     * What the start does when the file of the captioning is not available.
     *
     * @param process - The job.
     * @param captioning - The captioning, waiting.
     * @param file - Where the file is.
     * @returns How the job ends, or `null` when the file may be read.
     */
    private async unavailable(process: ProcessQueue, captioning: Captioning, file: FileCheck): Promise<ProcessOutcome | null> {
        switch (file.status) {
            case "pending_upload":
            case "processing":
                return await this.ledger.fileAwaited(captioning.uuid)
                    ? { id: process.id, result: "notYet", reason: `the file is ${file.status}`, retryAfterMs: FILE_WAIT_MS }
                    : { id: process.id, result: "skipped", reason: "the captioning ended meanwhile" };
            case "failed":
            case "expired":
            case "deleted":
                await this.ledger.fail(captioning.uuid, Failures.ofFile(file.status, file.failureReason));

                return { id: process.id, result: "skipped", reason: `the file is ${file.status}` };
            default:
                return null;
        }
    }

    private async handle(process: ProcessQueue, uuid: string, error: unknown): Promise<ProcessOutcome> {
        const verdict = await this.outcomes.judge(process, error);

        if (verdict.action !== "fail") return verdict.outcome;

        await this.ledger.fail(uuid, verdict.failure);

        return { id: process.id, result: "skipped", reason: `the captioning failed: ${verdict.failure.reason_code}` };
    }
}
