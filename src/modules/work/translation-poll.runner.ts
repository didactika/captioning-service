import { Injectable } from "@nestjs/common";
import { TrackStatus, type ProcessQueue, type Track } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { CaptioningLedger, TRANSLATION_STATUSES } from "../captionings/captioning-ledger";
import { ReviewItemsSchema } from "../captionings/captioning.schemas";
import { InboundService } from "../captionings/inbound.service";
import { TranslationClient } from "../clients/translation.client";
import { Dispatcher } from "./dispatcher";
import { ServiceOutcomes } from "./service-outcomes";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/** What the translation service says while it works on a request, as opposed to while the request waits in its queue. */
const RUNNING = new Set(["planning", "translating"]);

/**
 * `TRANSLATION_POLL`: reads the translation of a captioning through the API of
 * the translation service, takes the result of each language as soon as it is
 * done, with the fingerprint the service gave, and hands everything to
 * {@link InboundService}, exactly as the events would, until the translation
 * ends. When the service reports it running, the captioning moves to
 * `translating`. It reads the translation of every language asked for again
 * the same way, each by its own `request.uuid`, until every one ended. It
 * waits longer as the translation ages
 * (see {@link Dispatcher.pollDelayMs}).
 */
@Injectable()
export class TranslationPollRunner implements ProcessRunner {
    public constructor(
        private readonly prisma: PrismaService,
        private readonly translation: TranslationClient,
        private readonly inbound: InboundService,
        private readonly ledger: CaptioningLedger,
        private readonly dispatcher: Dispatcher,
        private readonly outcomes: ServiceOutcomes,
    ) {}

    /**
     * Runs the job.
     *
     * @param process - The job.
     * @returns How it went.
     */
    public async run(process: ProcessQueue): Promise<ProcessOutcome> {
        const { captioningUuid } = process.details as unknown as CaptioningJobDetails;
        const captioning = await this.prisma.captioning.findUnique({ where: { uuid: captioningUuid }, include: { tracks: true } });

        if (!captioning || !TRANSLATION_STATUSES.includes(captioning.status) || !captioning.translationUuid) return { id: process.id, result: "skipped", reason: "the captioning is no longer translating" };

        const requests = TranslationPollRunner.requestsOf(captioning.translationUuid, captioning.translationDone, captioning.tracks);
        const running: string[] = [];
        let since: string | null = null;

        try {
            for (const requestUuid of requests) {
                const status = await this.poll(captioningUuid, requestUuid, captioning.tracks);

                if (status.running) {
                    running.push(status.status);
                    since ??= status.createdAt;
                }
            }
        } catch (error) {
            const verdict = await this.outcomes.judge(process, error);

            if (verdict.action !== "fail") return verdict.outcome;

            await this.ledger.fail(captioningUuid, verdict.failure);

            return { id: process.id, result: "skipped", reason: verdict.failure.reason_code };
        }

        if (running.length === 0) return { id: process.id, result: "succeeded", reason: `${requests.length} translations ended` };

        return { id: process.id, result: "notYet", reason: `the translation is ${running.join(", ")}`, retryAfterMs: this.dispatcher.pollDelayMs(since) };
    }

    /**
     * The translation requests a poll reads: the translation of the
     * captioning until it ended, and the translation of every language asked
     * for again that still waits for it.
     *
     * @param translationUuid - The `request.uuid` of the translation of the captioning.
     * @param done - Whether it ended.
     * @param tracks - The languages of the captioning.
     * @returns The `request.uuid` of each.
     */
    private static requestsOf(translationUuid: string, done: boolean, tracks: readonly Track[]): string[] {
        const pending = tracks.filter((track) => track.status === TrackStatus.PENDING && track.translationUuid).map((track) => track.translationUuid!);

        return [...new Set([...(done ? [] : [translationUuid]), ...pending])];
    }

    /**
     * Reads one translation request and hands what it says to the inbound side.
     *
     * @param captioningUuid - The captioning.
     * @param requestUuid - The `request.uuid` of the translation.
     * @param tracks - The languages of the captioning, as read.
     * @returns Whether it still runs, its status and when it was taken.
     */
    private async poll(captioningUuid: string, requestUuid: string, tracks: readonly Track[]): Promise<{ running: boolean; status: string; createdAt: string | null }> {
        const remote = await this.translation.get(requestUuid);

        if (RUNNING.has(remote.status) || remote.targets.some((target) => target.status === "done")) await this.ledger.translationStarted(requestUuid);

        for (const target of remote.targets) {
            const track = tracks.find((one) => one.language === target.language);

            if (!track || track.status !== TrackStatus.PENDING || track.translationUuid !== requestUuid) continue;

            if (target.status === "done") {
                if (await this.prisma.resultPart.count({ where: { captioningUuid, origin: `translation:${target.language}` } }) > 0) continue;

                const { target: result } = await this.translation.result(requestUuid, target.language);

                await this.inbound.translationPart(requestUuid, target.language, { index: 0, count: 1, language: target.language, sha256: result.sha256 ?? "", segments: result.content.items, model: result.routes[0]?.model ?? null, reviewItems: ReviewItemsSchema.parse(result.review) });
            } else if (target.status === "failed" || target.status === "canceled") {
                await this.inbound.translationFailed(requestUuid, target.language, { reason_code: target.failure?.reason_code ?? target.status, message: target.failure?.message ?? `The translation into ${target.language} ended ${target.status}.`, retryable: false });
            }
        }

        if (remote.status === "canceled") {
            await this.inbound.translationCanceled(requestUuid);

            return { running: false, status: remote.status, createdAt: null };
        }

        if (["completed", "partially_completed", "failed"].includes(remote.status)) {
            const failure = remote.status === "failed" && remote.failure ? { reason_code: remote.failure.reason_code, message: remote.failure.message, retryable: remote.failure.retryable ?? false } : null;

            await this.inbound.translationEnded(requestUuid, remote.targets.map((target) => ({ language: target.language, status: target.status === "done" ? "done" as const : "failed" as const, ...(target.failure ? { reason_code: target.failure.reason_code } : {}) })), failure);

            return { running: false, status: remote.status, createdAt: null };
        }

        return { running: true, status: remote.status, createdAt: remote.created_at ?? null };
    }
}
