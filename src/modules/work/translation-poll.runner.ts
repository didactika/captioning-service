import { Injectable } from "@nestjs/common";
import { TrackStatus, type ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { CaptioningLedger, TRANSLATION_STATUSES } from "../captionings/captioning-ledger";
import { InboundService } from "../captionings/inbound.service";
import { TranslationClient } from "../clients/translation.client";
import SegmentFingerprint from "../tracks/segment-fingerprint";
import { Dispatcher } from "./dispatcher";
import ServiceOutcomes from "./service-outcomes";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";

/**
 * `TRANSLATION_POLL`: reads the translation of a captioning through the API of
 * the translation service, every `POLL_INTERVAL_MS`, takes the result of each
 * language as soon as it is done, and hands everything to
 * {@link InboundService}, exactly as the events would, until the translation ends.
 */
@Injectable()
export class TranslationPollRunner implements ProcessRunner {
    public constructor(
        private readonly prisma: PrismaService,
        private readonly translation: TranslationClient,
        private readonly inbound: InboundService,
        private readonly ledger: CaptioningLedger,
        private readonly dispatcher: Dispatcher,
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

            for (const target of remote.targets) {
                const track = captioning.tracks.find((one) => one.language === target.language);

                if (!track || track.status !== TrackStatus.PENDING) continue;

                if (target.status === "done") {
                    if (await this.prisma.resultPart.count({ where: { captioningUuid, origin: `translation:${target.language}` } }) > 0) continue;

                    const { target: result } = await this.translation.result(requestUuid, target.language);

                    await this.inbound.translationPart(requestUuid, target.language, { index: 0, count: 1, language: target.language, sha256: SegmentFingerprint.of(result.content.items), segments: result.content.items, model: result.routes[0]?.model ?? null });
                } else if (target.status === "failed" || target.status === "canceled") {
                    await this.inbound.translationFailed(requestUuid, target.language, { reason_code: target.failure?.reason_code ?? target.status, message: target.failure?.message ?? `The translation into ${target.language} ended ${target.status}.`, retryable: true });
                }
            }

            if (["completed", "failed", "canceled"].includes(remote.status)) {
                await this.inbound.translationEnded(requestUuid, remote.targets.map((target) => ({ language: target.language, status: target.status === "done" ? "done" as const : "failed" as const, ...(target.failure ? { reason_code: target.failure.reason_code } : {}) })));

                return { id: process.id, result: "succeeded", reason: `the translation is ${remote.status}` };
            }

            return { id: process.id, result: "notYet", reason: `the translation is ${remote.status}`, retryAfterMs: this.dispatcher.pollIntervalMs };
        } catch (error) {
            const verdict = ServiceOutcomes.judge(process, error);

            if (verdict.action !== "fail") return verdict.outcome;

            await this.ledger.fail(captioningUuid, { reason_code: verdict.code, message: verdict.message, retryable: true });

            return { id: process.id, result: "skipped", reason: verdict.code };
        }
    }
}
