import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CaptioningStatus, Prisma, ProcessType, TrackStatus, type Captioning } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { ProcessQueueService } from "../queue/process-queue.service";
import { CaptioningLedger, TRANSCRIPTION_STATUSES, TRANSLATION_STATUSES, WORKING_STATUSES } from "./captioning-ledger";
import { ManualCaptionAnswers } from "./manual-caption-answers";
import { QUEUE_PRIORITY } from "./captionings.service";
import { TrackLedger } from "./track-ledger";
import type { ReceivedFailure, ReceivedPart } from "../../types/captionings/inbound.types";
import type { CaptionContent } from "../../types/captionings/manual-caption.types";

/**
 * Takes what the file manager, transcription and translation tell about the
 * requests of a captioning, whether it arrives as events on the bus or is read from their API
 * by a poll. It never calls the network: it keeps the parts of each result,
 * moves tracks and captionings, and queues the jobs that do the rest. Every
 * message is matched by the `request.uuid` the captioning sent (by
 * `request.reference` for the answers of the file manager); a message of a
 * request the captioning no longer waits for is ignored, so they may arrive in
 * any order and more than once.
 */
@Injectable()
export class InboundService {
    private readonly grantRenewals: number;

    private readonly namespace: string;

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
        private readonly ledger: CaptioningLedger,
        private readonly queue: ProcessQueueService,
        private readonly tracks: TrackLedger,
        private readonly manualCaptions: ManualCaptionAnswers,
    ) {
        this.grantRenewals = config.getOrThrow<number>("MEDIA_GRANT_RENEWALS");
        this.namespace = config.getOrThrow<string>("EVENT_NAMESPACE");
    }

    /**
     * The file manager gave the read grant a captioning asked for. A captioning
     * still waiting queues its start again with it, and sends the transcription
     * with the address; one whose transcription asked for its medium
     * (`media_requested`) queues the provision, which gives the address to
     * the transcription service.
     *
     * @param captioningUuid - The captioning, from `request.reference`.
     * @param grant - The address of the grant and the rendition it reads.
     * @returns Whether a captioning was waiting for it.
     */
    public async grantIssued(captioningUuid: string, grant: { url: string; rendition: string }): Promise<boolean> {
        const captioning = await this.prisma.captioning.findFirst({ where: { uuid: captioningUuid, status: { in: [CaptioningStatus.WAITING, ...TRANSCRIPTION_STATUSES] } } });

        if (!captioning) return false;

        const next = captioning.status === CaptioningStatus.WAITING ? ProcessType.CAPTIONING_START : ProcessType.MEDIA_PROVISION;

        await this.queue.enqueue(next, { captioningUuid, grant }, { priority: QUEUE_PRIORITY[captioning.priority] });

        return true;
    }

    /**
     * The transcription service reached the turn of a captioning ordered
     * without the address of its medium: the provision asks the file manager
     * for a short read grant now and gives its address with `provide_media`.
     *
     * @param requestUuid - The `request.uuid` of the transcription.
     * @returns Whether a captioning was waiting for it.
     */
    public async mediaRequested(requestUuid: string): Promise<boolean> {
        const captioning = await this.prisma.captioning.findFirst({ where: { transcriptionUuid: requestUuid, status: { in: [...TRANSCRIPTION_STATUSES] } } });

        if (!captioning) return false;

        await this.queue.enqueue(ProcessType.MEDIA_PROVISION, { captioningUuid: captioning.uuid }, { priority: QUEUE_PRIORITY[captioning.priority] });

        return true;
    }

    /**
     * The transcription service started the transcription of a captioning.
     *
     * @param requestUuid - The `request.uuid` of the transcription.
     */
    public async transcriptionStarted(requestUuid: string): Promise<void> {
        const captioning = await this.prisma.captioning.findFirst({ where: { transcriptionUuid: requestUuid, status: CaptioningStatus.TRANSCRIPTION_REQUESTED } });

        if (captioning) await this.ledger.move(captioning.uuid, [CaptioningStatus.TRANSCRIPTION_REQUESTED], CaptioningStatus.TRANSCRIBING);
    }

    /**
     * The translation service started the translation of a captioning.
     *
     * @param requestUuid - The `request.uuid` of the translation.
     */
    public async translationStarted(requestUuid: string): Promise<void> {
        const captioning = await this.prisma.captioning.findFirst({ where: { translationUuid: requestUuid, status: CaptioningStatus.TRANSLATION_REQUESTED } });

        if (captioning) await this.ledger.move(captioning.uuid, [CaptioningStatus.TRANSLATION_REQUESTED], CaptioningStatus.TRANSLATING);
    }

    /**
     * The file manager refused the read grant. A file whose content has not
     * arrived yet is asked for again a minute later, up to
     * `MEDIA_GRANT_RENEWALS` times; anything else fails the captioning.
     *
     * @param captioningUuid - The captioning, from `request.reference`.
     * @param failure - Why.
     */
    public async grantRefused(captioningUuid: string, failure: ReceivedFailure): Promise<void> {
        const captioning = await this.prisma.captioning.findFirst({ where: { uuid: captioningUuid, status: { in: [CaptioningStatus.WAITING, ...TRANSCRIPTION_STATUSES] } } });

        if (!captioning) return;

        if (failure.retryable && captioning.grantRenewals < this.grantRenewals) {
            await runTransaction(async () => {
                await activeClient().captioning.update({ where: { uuid: captioningUuid }, data: { grantRenewals: { increment: 1 } } });
                await this.queue.enqueue(captioning.status === CaptioningStatus.WAITING ? ProcessType.CAPTIONING_START : ProcessType.MEDIA_PROVISION, { captioningUuid }, { priority: QUEUE_PRIORITY[captioning.priority], availableAt: new Date(Date.now() + 60_000) });
            });

            return;
        }

        const code = failure.reason_code === "no_audio" ? "no_audio" : `file_manager_${failure.reason_code}`.slice(0, 60);

        await this.ledger.fail(captioningUuid, { reason_code: code, message: failure.message, retryable: failure.retryable });
    }

    /**
     * The file manager answered the order for the caption a person wrote in
     * the language of the speech: with its content, or refusing because the
     * file has none or it could not be read. The answer is kept; the job that
     * waits for it goes on by itself. A refusal never fails the captioning: it
     * goes on from the transcription.
     *
     * @param captioningUuid - The captioning, from `request.reference`.
     * @param caption - The caption read, or `null` when it was refused.
     * @param reason - Why it was refused.
     * @returns Whether a captioning was waiting for it.
     */
    public async manualCaptionAnswered(captioningUuid: string, caption: CaptionContent | null, reason?: string): Promise<boolean> {
        const captioning = await this.prisma.captioning.findFirst({
            where: { uuid: captioningUuid, status: { in: [CaptioningStatus.WAITING, ...TRANSCRIPTION_STATUSES, CaptioningStatus.TRANSCRIBED] }, manualCaptionAskedAt: { not: null } },
        });

        if (!captioning) return false;

        await this.manualCaptions.keep(captioningUuid, caption ? ManualCaptionAnswers.from(caption) : { found: false, reason: reason ?? "none" });

        return true;
    }

    /**
     * The file manager stored a caption this service asked for, or kept the one
     * a person had put there.
     *
     * @param requester - The namespace that asked; answers to others are ignored.
     * @param reference - The `request.reference` of the order: `<captioning>:<language>`.
     * @param key - The key of the attachment.
     * @param kept - Whether the caption of a person was kept.
     * @returns Whether a track was waiting for it.
     */
    public async captionStored(requester: string | undefined, reference: string | null | undefined, key: string, kept: boolean): Promise<boolean> {
        const track = this.trackOf(requester, reference);

        if (!track) return false;

        const captioning = await this.prisma.captioning.findFirst({ where: { uuid: track.captioningUuid, status: { in: [...WORKING_STATUSES] } } });

        return captioning ? await this.tracks.published(captioning, track.language, key, kept) : false;
    }

    /**
     * The file manager refused to store a caption for another reason than a
     * caption of a person being there: the captioning fails.
     *
     * @param requester - The namespace that asked.
     * @param reference - The `request.reference` of the order.
     * @param failure - Why.
     */
    public async captionRefused(requester: string, reference: string | null | undefined, failure: ReceivedFailure): Promise<void> {
        const track = this.trackOf(requester, reference);

        if (!track) return;

        await this.ledger.fail(track.captioningUuid, { reason_code: `file_manager_${failure.reason_code}`.slice(0, 60), message: failure.message, retryable: failure.retryable });
    }

    private trackOf(requester: string | undefined, reference: string | null | undefined): { captioningUuid: string; language: string } | null {
        if (requester !== this.namespace || !reference) return null;

        const [captioningUuid, language] = reference.split(":");

        return captioningUuid && language ? { captioningUuid, language } : null;
    }

    /**
     * A part of the result of a transcription arrived.
     *
     * @param requestUuid - The `request.uuid` of the transcription.
     * @param part - The part.
     * @returns Whether a captioning was waiting for it.
     */
    public async transcriptionPart(requestUuid: string, part: ReceivedPart): Promise<boolean> {
        const captioning = await this.prisma.captioning.findFirst({ where: { transcriptionUuid: requestUuid, status: { in: [...TRANSCRIPTION_STATUSES] } } });

        if (!captioning) return false;

        await this.keepPart(captioning, "transcription", part, ProcessType.TRANSCRIPT_READY, { captioningUuid: captioning.uuid });

        return true;
    }

    /**
     * The main language of a transcription was found.
     *
     * @param requestUuid - The `request.uuid` of the transcription.
     * @param language - The language.
     */
    public async languageDetected(requestUuid: string, language: string): Promise<void> {
        await this.prisma.captioning.updateMany({ where: { transcriptionUuid: requestUuid, language: null }, data: { language } });
    }

    /**
     * A transcription failed. An address that no longer gives access is asked
     * for again with a new read grant, up to `MEDIA_GRANT_RENEWALS` times;
     * anything else fails the captioning.
     *
     * @param requestUuid - The `request.uuid` of the transcription.
     * @param failure - Why.
     */
    public async transcriptionFailed(requestUuid: string, failure: ReceivedFailure): Promise<void> {
        const captioning = await this.prisma.captioning.findFirst({ where: { transcriptionUuid: requestUuid, status: { in: [...TRANSCRIPTION_STATUSES] } } });

        if (!captioning) return;

        if (failure.reason_code === "media_access_denied" && captioning.grantRenewals < this.grantRenewals) {
            await runTransaction(async () => {
                const renewed = await this.ledger.move(captioning.uuid, TRANSCRIPTION_STATUSES, CaptioningStatus.WAITING, { transcriptionUuid: null, grantRenewals: { increment: 1 } }, "media_access_denied");

                if (renewed) await this.queue.enqueue(ProcessType.CAPTIONING_START, { captioningUuid: captioning.uuid }, { priority: QUEUE_PRIORITY[captioning.priority] });
            });

            return;
        }

        await this.ledger.fail(captioning.uuid, { reason_code: `transcription_${failure.reason_code}`.slice(0, 60), message: failure.message, retryable: failure.retryable });
    }

    /**
     * A part of the result of one target language of a translation arrived.
     *
     * @param requestUuid - The `request.uuid` of the translation.
     * @param language - The target language.
     * @param part - The part.
     * @returns Whether a track was waiting for it.
     */
    public async translationPart(requestUuid: string, language: string, part: ReceivedPart): Promise<boolean> {
        const captioning = await this.prisma.captioning.findFirst({ where: { translationUuid: requestUuid, status: { in: [...TRANSLATION_STATUSES] } } });

        if (!captioning) return false;

        const track = await this.prisma.track.findUnique({ where: { captioningUuid_language: { captioningUuid: captioning.uuid, language } } });

        if (!track || track.status !== TrackStatus.PENDING) return false;

        await this.keepPart(captioning, `translation:${language}`, part, ProcessType.TRANSLATION_READY, { captioningUuid: captioning.uuid, language });

        return true;
    }

    /**
     * One target language of a translation failed, or, without a language, the
     * whole translation: its tracks fail, and the captioning closes if nothing
     * else is open.
     *
     * @param requestUuid - The `request.uuid` of the translation.
     * @param language - The target language, or `null` for the whole translation.
     * @param failure - Why.
     */
    public async translationFailed(requestUuid: string, language: string | null, failure: ReceivedFailure): Promise<void> {
        const captioning = await this.prisma.captioning.findFirst({ where: { translationUuid: requestUuid, status: { in: [...TRANSLATION_STATUSES] } } });

        if (!captioning) return;

        await runTransaction(async () => {
            await activeClient().track.updateMany({
                where: { captioningUuid: captioning.uuid, kind: "translated", status: TrackStatus.PENDING, ...(language ? { language } : {}) },
                data: { status: TrackStatus.FAILED, failure: { ...failure, reason_code: `translation_${failure.reason_code}`.slice(0, 60) } as unknown as Prisma.InputJsonValue },
            });

            if (!language) await activeClient().captioning.update({ where: { uuid: captioning.uuid }, data: { translationDone: true } });

            await this.ledger.closeIfDone(captioning.uuid);
        });
    }

    /**
     * Every target language of a translation has ended: the ones that failed
     * fail their tracks; the ones done wait for their results, which may still
     * be on their way.
     *
     * @param requestUuid - The `request.uuid` of the translation.
     * @param targets - How each target language ended.
     */
    public async translationEnded(requestUuid: string, targets: readonly { language: string; status: "done" | "failed"; reason_code?: string }[]): Promise<void> {
        const captioning = await this.prisma.captioning.findFirst({ where: { translationUuid: requestUuid, status: { in: [...TRANSLATION_STATUSES] } } });

        if (!captioning) return;

        await runTransaction(async () => {
            await activeClient().captioning.update({ where: { uuid: captioning.uuid }, data: { translationDone: true } });

            for (const target of targets.filter((one) => one.status === "failed")) {
                await activeClient().track.updateMany({
                    where: { captioningUuid: captioning.uuid, language: target.language, status: TrackStatus.PENDING },
                    data: { status: TrackStatus.FAILED, failure: { reason_code: `translation_${target.reason_code ?? "failed"}`.slice(0, 60), message: "The translation into this language failed.", retryable: true } as Prisma.InputJsonValue },
                });
            }

            await this.ledger.closeIfDone(captioning.uuid);
        });
    }

    private async keepPart(captioning: Captioning, origin: string, part: ReceivedPart, next: ProcessType, details: { captioningUuid: string; language?: string }): Promise<void> {
        await runTransaction(async () => {
            await activeClient().resultPart.createMany({
                data: [{
                    captioningUuid: captioning.uuid,
                    origin,
                    index: part.index,
                    count: part.count,
                    payload: { language: part.language, sha256: part.sha256, model: part.model, segments: part.segments } as unknown as Prisma.InputJsonValue,
                }],
                skipDuplicates: true,
            });

            const received = await activeClient().resultPart.count({ where: { captioningUuid: captioning.uuid, origin } });

            if (received >= part.count) {
                if (origin === "transcription") await this.ledger.move(captioning.uuid, TRANSCRIPTION_STATUSES, CaptioningStatus.TRANSCRIBED, { transcribedAt: new Date() });

                await this.queue.enqueue(next as typeof ProcessType.TRANSCRIPT_READY, details as { captioningUuid: string }, { priority: QUEUE_PRIORITY[captioning.priority] });
            }
        });
    }
}
