import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CaptioningStatus, ProcessType } from "@prisma/client";
import { z } from "zod";
import DatabaseClock from "../../database/database-clock";
import { PrismaService } from "../../database/prisma.service";
import { activeClient } from "../../database/transaction-context";
import { GrantVault } from "../events/security/grant-vault";
import { ProcessQueueService } from "../queue/process-queue.service";
import { CaptioningLedger, QUEUE_PRIORITY, TRANSCRIPTION_STATUSES } from "./captioning-ledger";
import Failures from "./failures";
import { FileMirror } from "./file-mirror";
import { ManualCaptionAnswers } from "./manual-caption-answers";
import type { EndedTarget } from "../../types/captionings/captioning-ledger.types";
import type { ReceivedFailure, ReceivedPart } from "../../types/captionings/inbound.types";
import type { CaptionContent } from "../../types/captionings/manual-caption.types";

/**
 * Takes what the file manager, transcription and translation tell about the
 * requests of a captioning, whether it arrives as events on the bus or is
 * read from their API by a poll, and hands it to the {@link CaptioningLedger},
 * which writes every change. It never calls the network. Every message is
 * matched by the `request.uuid` the captioning sent (by `request.reference`
 * for the answers of the file manager); a message of a request the captioning
 * no longer waits for is ignored, so they may arrive in any order and more
 * than once.
 */
@Injectable()
export class InboundService {
    private readonly logger = new Logger(InboundService.name);

    private readonly grantRenewals: number;

    private readonly namespace: string;

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
        private readonly ledger: CaptioningLedger,
        private readonly queue: ProcessQueueService,
        private readonly manualCaptions: ManualCaptionAnswers,
        private readonly vault: GrantVault,
        private readonly files: FileMirror,
    ) {
        this.grantRenewals = config.getOrThrow<number>("MEDIA_GRANT_RENEWALS");
        this.namespace = config.getOrThrow<string>("EVENT_NAMESPACE");
    }

    /**
     * The file manager gave the read grant a captioning asked for. Its uuid is
     * kept to revoke it later; its address goes to the job that uses it,
     * sealed for this service when it can be: the start of a captioning still
     * waiting, or the provision of the medium the transcription asked for.
     *
     * @param captioningUuid - The captioning, from `request.reference`.
     * @param grant - The grant: its uuid, its address and the rendition it reads.
     * @param grant.uuid - The grant.
     * @param grant.url - Its address.
     * @param grant.rendition - The rendition it reads.
     * @returns Whether a captioning was waiting for it.
     */
    public async grantIssued(captioningUuid: string, grant: { uuid?: string; url: string; rendition: string }): Promise<boolean> {
        if (!InboundService.isUuid(captioningUuid)) return false;

        return await this.ledger.grantIssued(captioningUuid, grant.uuid ?? null, async (captioning) => {
            const next = captioning.status === CaptioningStatus.WAITING ? ProcessType.CAPTIONING_START : ProcessType.MEDIA_PROVISION;

            await this.queue.enqueue(next, { captioningUuid, grant: this.vault.keep(grant) }, { priority: QUEUE_PRIORITY[captioning.priority] });
        });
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
        return await this.ledger.mediaRequested(requestUuid, async (captioning) => {
            await this.queue.enqueue(ProcessType.MEDIA_PROVISION, { captioningUuid: captioning.uuid }, { priority: QUEUE_PRIORITY[captioning.priority] });
        });
    }

    /**
     * The transcription service started the transcription of a captioning.
     *
     * @param requestUuid - The `request.uuid` of the transcription.
     */
    public async transcriptionStarted(requestUuid: string): Promise<void> {
        await this.ledger.transcriptionStarted(requestUuid);
    }

    /**
     * The translation service started the translation of a captioning.
     *
     * @param requestUuid - The `request.uuid` of the translation.
     */
    public async translationStarted(requestUuid: string): Promise<void> {
        await this.ledger.translationStarted(requestUuid);
    }

    /**
     * The file manager refused the read grant. A refusal it calls retryable is
     * asked for again a minute later, by the clock of the database, up to
     * `MEDIA_GRANT_RENEWALS` times; anything else fails the captioning with
     * `file_manager_<code>`. A file that is not available fails it with
     * `file_manager_file_failed` or `file_manager_file_expired` when the
     * events of the file manager told which, and `file_manager_file_not_available` otherwise.
     *
     * @param captioningUuid - The captioning, from `request.reference`.
     * @param failure - Why.
     */
    public async grantRefused(captioningUuid: string, failure: ReceivedFailure): Promise<void> {
        if (!InboundService.isUuid(captioningUuid)) return;

        const captioning = await activeClient(this.prisma).captioning.findFirst({ where: { uuid: captioningUuid, status: { in: [CaptioningStatus.WAITING, ...TRANSCRIPTION_STATUSES] } } });

        if (!captioning) return;

        if (failure.retryable && captioning.grantRenewals < this.grantRenewals) {
            await this.ledger.grantRenewed(captioningUuid, async (current) => {
                const next = current.status === CaptioningStatus.WAITING ? ProcessType.CAPTIONING_START : ProcessType.MEDIA_PROVISION;

                await this.queue.enqueue(next, { captioningUuid }, { priority: QUEUE_PRIORITY[current.priority], availableAt: await DatabaseClock.after(60_000) });
            });

            return;
        }

        const known = failure.reason_code === "file_not_available" ? await this.files.of(captioning.fileUuid) : null;

        if (known?.status === "failed" || known?.status === "expired") {
            await this.ledger.fail(captioningUuid, Failures.ofFile(known.status, known.failureReason));

            return;
        }

        await this.ledger.fail(captioningUuid, Failures.remote("file_manager", failure));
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
        if (!InboundService.isUuid(captioningUuid)) return false;

        const captioning = await activeClient(this.prisma).captioning.findFirst({ where: { uuid: captioningUuid, manualCaptionAskedAt: { not: null } } });

        if (!captioning) return false;

        const given = caption ? ManualCaptionAnswers.from(caption) : { found: false as const, reason: reason ?? "none" };
        const waits = [CaptioningStatus.WAITING, ...TRANSCRIPTION_STATUSES, CaptioningStatus.TRANSCRIBED].includes(captioning.status);
        const standing = waits ? await this.manualCaptions.keep(captioningUuid, given) : await this.manualCaptions.of(captioningUuid);

        if (given.found && !(standing?.found && standing.key === given.key)) {
            const why = `the caption ${given.key} written by a person arrived after the captioning ${standing?.found === false ? `had gone on without one (${standing.reason})` : "had moved on"}; it was not used`;

            this.logger.warn(`Captioning ${captioningUuid}: ${why}`);
            await this.ledger.answerIgnored(captioningUuid, why);
        }

        return waits ? await this.ledger.manualCaptionAnswered(captioningUuid) : false;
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

        return track ? await this.ledger.trackPublished(track.captioningUuid, track.language, key, kept) : false;
    }

    /**
     * The file manager refused to store a caption for another reason than a
     * caption of a person being there. A file that no longer exists fails the
     * captioning, a refusal the file manager calls not retryable fails its
     * track, and one it calls retryable is sent again later.
     *
     * @param requester - The namespace that asked.
     * @param reference - The `request.reference` of the order.
     * @param failure - Why.
     */
    public async captionRefused(requester: string, reference: string | null | undefined, failure: ReceivedFailure): Promise<void> {
        const track = this.trackOf(requester, reference);

        if (track) await this.ledger.trackStoreRefused(track.captioningUuid, track.language, failure);
    }

    private trackOf(requester: string | undefined, reference: string | null | undefined): { captioningUuid: string; language: string } | null {
        if (requester !== this.namespace || !reference) return null;

        const [captioningUuid, language] = reference.split(":");

        return captioningUuid && language && InboundService.isUuid(captioningUuid) ? { captioningUuid, language } : null;
    }

    /**
     * Whether a `request.reference` an answer brings back can name a
     * captioning. Every order of this service writes the uuid of its
     * captioning there; anything else names none, and is ignored instead of
     * being looked for in the database, which would refuse it.
     *
     * @param value - The reference.
     * @returns Whether it is a uuid.
     */
    private static isUuid(value: string): boolean {
        return z.uuid().safeParse(value).success;
    }

    /**
     * A part of the result of a transcription arrived.
     *
     * @param requestUuid - The `request.uuid` of the transcription.
     * @param part - The part.
     * @returns Whether a captioning was waiting for it.
     */
    public async transcriptionPart(requestUuid: string, part: ReceivedPart): Promise<boolean> {
        return await this.ledger.transcriptionPart(requestUuid, part);
    }

    /**
     * The main language of a transcription was found.
     *
     * @param requestUuid - The `request.uuid` of the transcription.
     * @param language - The language.
     * @param firedAt - When it was found; the newest counts.
     */
    public async languageDetected(requestUuid: string, language: string, firedAt: Date): Promise<void> {
        await this.ledger.languageDetected(requestUuid, language, firedAt);
    }

    /**
     * A transcription failed. An address that no longer gives access is asked
     * for again with a new read grant, up to `MEDIA_GRANT_RENEWALS` times;
     * anything else fails the captioning with `transcription_<code>`.
     *
     * @param requestUuid - The `request.uuid` of the transcription.
     * @param failure - Why.
     */
    public async transcriptionFailed(requestUuid: string, failure: ReceivedFailure): Promise<void> {
        if (failure.reason_code === "media_access_denied" && await this.ledger.transcriptionRenewed(requestUuid, this.grantRenewals)) return;

        await this.ledger.transcriptionFailed(requestUuid, Failures.remote("transcription", failure));
    }

    /**
     * The transcription service canceled a transcription. When the captioning
     * asked for it, the captioning has ended and nothing happens; otherwise it
     * fails with `transcription_canceled`.
     *
     * @param requestUuid - The `request.uuid` of the transcription.
     * @returns Whether a captioning was waiting for it.
     */
    public async transcriptionCanceled(requestUuid: string): Promise<boolean> {
        return await this.ledger.transcriptionFailed(requestUuid, Failures.of("transcription", "canceled", "The transcription service canceled the transcription."));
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
        return await this.ledger.translationPart(requestUuid, language, part);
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
        await this.ledger.translationFailed(requestUuid, language, Failures.remote("translation", failure));
    }

    /**
     * Every target language of a translation has ended: `completed`,
     * `partially_completed` (some done, some failed) or `failed` (none
     * done, with the failure of the whole request).
     *
     * @param requestUuid - The `request.uuid` of the translation.
     * @param targets - How each target language ended.
     * @param failure - Why the whole request failed, when none was done.
     */
    public async translationEnded(requestUuid: string, targets: readonly EndedTarget[], failure: ReceivedFailure | null = null): Promise<void> {
        await this.ledger.translationEnded(requestUuid, targets, failure ? Failures.remote("translation", failure) : null);
    }

    /**
     * The translation service canceled a translation. When the captioning
     * asked for it, the captioning has ended and nothing happens; otherwise its
     * open translations fail with `translation_canceled`.
     *
     * @param requestUuid - The `request.uuid` of the translation.
     * @returns Whether a captioning was waiting for it.
     */
    public async translationCanceled(requestUuid: string): Promise<boolean> {
        return await this.ledger.translationCanceled(requestUuid);
    }
}
