import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CaptioningStatus, Prisma, ProcessType, TrackStatus, type Captioning } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { ProcessQueueService } from "../queue/process-queue.service";
import { CaptioningLedger } from "./captioning-ledger";
import { QUEUE_PRIORITY } from "./captionings.service";
import type { SegmentBody } from "../../types/events/event.types";

/** A part of a result, as transcription or translation tell it. */
export interface ReceivedPart {
    readonly index: number;
    readonly count: number;
    readonly language: string | null;
    readonly sha256: string;
    readonly segments: readonly SegmentBody[];
    readonly model: string | null;
}

/** Why the other service could not do its part. */
export interface ReceivedFailure {
    readonly reason_code: string;
    readonly message: string;
    readonly retryable: boolean;
}

/**
 * Takes what transcription and translation tell about the requests of a
 * captioning, whether it arrives as events on the bus or is read from their API
 * by a poll. It never calls the network: it keeps the parts of each result,
 * moves tracks and captionings, and queues the jobs that do the rest. Every
 * message is matched by the `request.uuid` the captioning sent; a message of a
 * request the captioning no longer waits for is ignored, so they may arrive in
 * any order and more than once.
 */
@Injectable()
export class InboundService {
    private readonly grantRenewals: number;

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
        private readonly ledger: CaptioningLedger,
        private readonly queue: ProcessQueueService,
    ) {
        this.grantRenewals = config.getOrThrow<number>("MEDIA_GRANT_RENEWALS");
    }

    /**
     * A part of the result of a transcription arrived.
     *
     * @param requestUuid - The `request.uuid` of the transcription.
     * @param part - The part.
     * @returns Whether a captioning was waiting for it.
     */
    public async transcriptionPart(requestUuid: string, part: ReceivedPart): Promise<boolean> {
        const captioning = await this.prisma.captioning.findFirst({ where: { transcriptionUuid: requestUuid, status: CaptioningStatus.TRANSCRIBING } });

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
        const captioning = await this.prisma.captioning.findFirst({ where: { transcriptionUuid: requestUuid, status: CaptioningStatus.TRANSCRIBING } });

        if (!captioning) return;

        if (failure.reason_code === "media_access_denied" && captioning.grantRenewals < this.grantRenewals) {
            await runTransaction(async () => {
                const renewed = await this.ledger.move(captioning.uuid, [CaptioningStatus.TRANSCRIBING], CaptioningStatus.WAITING, { transcriptionUuid: null, grantRenewals: { increment: 1 } }, "media_access_denied");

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
        const captioning = await this.prisma.captioning.findFirst({ where: { translationUuid: requestUuid, status: CaptioningStatus.TRANSLATING } });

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
        const captioning = await this.prisma.captioning.findFirst({ where: { translationUuid: requestUuid, status: CaptioningStatus.TRANSLATING } });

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
        const captioning = await this.prisma.captioning.findFirst({ where: { translationUuid: requestUuid, status: CaptioningStatus.TRANSLATING } });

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
                await this.queue.enqueue(next as typeof ProcessType.TRANSCRIPT_READY, details as { captioningUuid: string }, { priority: QUEUE_PRIORITY[captioning.priority] });
            }
        });
    }
}
