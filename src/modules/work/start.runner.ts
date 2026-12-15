import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CaptioningStatus, ProcessType, type ProcessQueue } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../../database/prisma.service";
import { runTransaction } from "../../database/transaction-context";
import { CaptioningLedger } from "../captionings/captioning-ledger";
import { QUEUE_PRIORITY } from "../captionings/captionings.service";
import { ProcessQueueService } from "../queue/process-queue.service";
import { FileManagerClient } from "../clients/file-manager.client";
import type { Rendition } from "../../types/clients/file-manager.types";
import { Dispatcher } from "./dispatcher";
import { FileManagerOrders } from "./file-manager-orders";
import { ManualCaptions } from "./manual-captions";
import ServiceOutcomes from "./service-outcomes";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/**
 * `CAPTIONING_START`: when fewer than `TRANSCRIPTION_MAX_IN_FLIGHT` captionings
 * are being transcribed (one whose transcript arrived whole no longer counts,
 * even while it waits for a translation slot), gets a read grant of `MEDIA_GRANT_SECONDS` for the
 * lightest rendition of the file with audio and sends `transcribe_media`.
 * Through the API of the file manager (`FILE_MANAGER_TRANSPORT=api`) it does
 * both at once. By the bus it first sends `issue_read_grant` and ends; the
 * answer `read_grant_issued` queues this job again with the grant, which then
 * sends `transcribe_media`. A file without audio, or that no longer exists,
 * fails the captioning.
 *
 * Before any of that, when the request tells the language of the speech and
 * `EXISTING_MANUAL_CAPTIONS=use`, the caption a person wrote in that language
 * is looked for: when the file has one, nothing is transcribed and
 * `TRANSCRIPT_READY` is queued to translate from it.
 */
@Injectable()
export class StartRunner implements ProcessRunner {
    private readonly maxInFlight: number;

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
    ) {
        this.maxInFlight = config.getOrThrow<number>("TRANSCRIPTION_MAX_IN_FLIGHT");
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

        if (!captioning || captioning.status !== CaptioningStatus.WAITING) return { id: process.id, result: "skipped", reason: `the captioning is ${captioning?.status.toLowerCase() ?? "gone"}` };
        if (captioning.sourceLanguage && !grant) {
            let caption: Awaited<ReturnType<ManualCaptions["find"]>>;

            try {
                caption = await this.manual.find(captioning, captioning.sourceLanguage);
            } catch (error) {
                return await this.handle(process, captioning.uuid, error);
            }

            if (caption === "waiting") return { id: process.id, result: "notYet", reason: "waiting for the caption of a person from the file manager", retryAfterMs: 2000 };

            if (caption.found) {
                await this.queue.enqueue(ProcessType.TRANSCRIPT_READY, { captioningUuid }, { priority: QUEUE_PRIORITY[captioning.priority] });

                return { id: process.id, result: "succeeded", reason: `nothing to transcribe: a person wrote the caption ${caption.key}` };
            }
        }

        if (await this.prisma.captioning.count({ where: { status: CaptioningStatus.TRANSCRIBING, transcribedAt: null } }) >= this.maxInFlight) {
            return { id: process.id, result: "notYet", reason: "TRANSCRIPTION_MAX_IN_FLIGHT reached", retryAfterMs: 5000 };
        }

        if (this.fileManagerByBus && !grant) {
            await runTransaction(async () => await this.fileManager.askGrant(captioning.uuid, captioning.fileUuid, captioning.rendition ?? "audio"));

            return { id: process.id, result: "succeeded", reason: "read grant asked to the file manager" };
        }

        let rendition = grant?.rendition ?? captioning.rendition;
        let library = { libraryProvider: captioning.libraryProvider, libraryExternalId: captioning.libraryExternalId };
        let fileName = captioning.fileName;
        const transcriptionUuid = randomUUID();
        let url: string;

        try {
            if (grant) {
                url = grant.url;
            } else {
                if (!rendition) {
                    const file = await this.files.file(captioning.fileUuid);
                    const chosen = StartRunner.lightestWithAudio(file.renditions ?? []);

                    library = { libraryProvider: file.library.provider, libraryExternalId: file.library.external_id };
                    fileName = file.name;

                    if (!chosen) {
                        await this.ledger.fail(captioning.uuid, { reason_code: "no_audio", message: "No rendition of the file has audio.", retryable: false });

                        return { id: process.id, result: "skipped", reason: "the file has no audio" };
                    }

                    rendition = chosen.key;
                }

                url = await this.files.grant(captioning.fileUuid, rendition, this.grantSeconds);
            }
        } catch (error) {
            return await this.handle(process, captioning.uuid, error);
        }

        const order = {
            name: "transcribe_media" as const,
            body: {
                request: { uuid: transcriptionUuid, reference: captioning.uuid, priority: captioning.priority },
                media: { url },
                options: { languages: captioning.sourceLanguage ? [captioning.sourceLanguage] : [] },
            },
        };

        try {
            await this.dispatcher.callApi(order);
        } catch (error) {
            return await this.handle(process, captioning.uuid, error);
        }

        const sent = await runTransaction(async () => {
            const moved = await this.ledger.move(captioning.uuid, [CaptioningStatus.WAITING], CaptioningStatus.TRANSCRIBING, {
                transcriptionUuid,
                rendition,
                ...library,
                fileName,
                startedAt: captioning.startedAt ?? new Date(),
            });

            if (moved) await this.dispatcher.record(order, captioning.uuid, captioning.priority);

            return moved !== null;
        });

        return sent ? { id: process.id, result: "succeeded", reason: `transcription ${transcriptionUuid} asked` } : { id: process.id, result: "skipped", reason: "the captioning was canceled meanwhile" };
    }

    private static lightestWithAudio(renditions: readonly Rendition[]): Rendition | undefined {
        const weight = (one: Rendition): number => (one.kind === "audio" ? 0 : 1) * 1e15 + (one.size_bytes ?? 1e14);

        return renditions.filter((one) => one.has_audio).sort((one, other) => weight(one) - weight(other))[0];
    }

    private async handle(process: ProcessQueue, uuid: string, error: unknown): Promise<ProcessOutcome> {
        const verdict = ServiceOutcomes.judge(process, error);

        if (verdict.action !== "fail") return verdict.outcome;

        await this.ledger.fail(uuid, { reason_code: verdict.code, message: verdict.message, retryable: false });

        return { id: process.id, result: "skipped", reason: `the captioning failed: ${verdict.code}` };
    }
}
