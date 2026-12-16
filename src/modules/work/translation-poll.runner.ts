import { Injectable } from "@nestjs/common";
import { TrackStatus, type ProcessQueue } from "@prisma/client";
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
 * `translating`. It waits longer as the translation ages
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

        const requestUuid = captioning.translationUuid;

        try {
            const remote = await this.translation.get(requestUuid);

            if (RUNNING.has(remote.status) || remote.targets.some((target) => target.status === "done")) await this.ledger.translationStarted(requestUuid);

            for (const target of remote.targets) {
                const track = captioning.tracks.find((one) => one.language === target.language);

                if (!track || track.status !== TrackStatus.PENDING) continue;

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

                return { id: process.id, result: "succeeded", reason: "the translation was canceled" };
            }

            if (["completed", "partially_completed", "failed"].includes(remote.status)) {
                const failure = remote.status === "failed" && remote.failure ? { reason_code: remote.failure.reason_code, message: remote.failure.message, retryable: remote.failure.retryable ?? false } : null;

                await this.inbound.translationEnded(requestUuid, remote.targets.map((target) => ({ language: target.language, status: target.status === "done" ? "done" as const : "failed" as const, ...(target.failure ? { reason_code: target.failure.reason_code } : {}) })), failure);

                return { id: process.id, result: "succeeded", reason: `the translation is ${remote.status}` };
            }

            return { id: process.id, result: "notYet", reason: `the translation is ${remote.status}`, retryAfterMs: this.dispatcher.pollDelayMs(remote.created_at) };
        } catch (error) {
            const verdict = await this.outcomes.judge(process, error);

            if (verdict.action !== "fail") return verdict.outcome;

            await this.ledger.fail(captioningUuid, verdict.failure);

            return { id: process.id, result: "skipped", reason: verdict.failure.reason_code };
        }
    }
}
