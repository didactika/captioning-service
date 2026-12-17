import { Injectable } from "@nestjs/common";
import type { ProcessQueue } from "@prisma/client";
import { FileManagerClient } from "../clients/file-manager.client";
import { TranscriptionClient } from "../clients/transcription.client";
import { TranslationClient } from "../clients/translation.client";
import type { ProcessOutcome, ProcessRunner } from "../../types/queue/process-queue.types";
import type { RemoteCancellationDetails } from "../../types/queue/process-details.types";

/** How long each round waits after the one before failed: a minute, ten, an hour, three, six and twelve. */
const ROUND_WAITS_MS: readonly number[] = [60_000, 600_000, 3_600_000, 10_800_000, 21_600_000, 43_200_000];

/**
 * `REMOTE_CANCELLATION`: once a captioning ended, tells the other services
 * through their API what it no longer needs: with `SERVICES_TRANSPORT=api`,
 * the transcription or translation still running (also one whose call was on
 * its way when the captioning ended); and, whenever `FILE_MANAGER_URL` is
 * set, its read grants, revoked so that their addresses stop working. On the
 * bus the cancellation orders do the first instead. A request or a grant they
 * no longer know counts as done.
 *
 * A round that fails waits longer each time, up to twelve hours, without
 * spending the attempts of the job; after the last one the job fails, and the
 * worker raises `remote_cancel_undelivered` for the operators. The captioning
 * itself has ended and does not change.
 */
@Injectable()
export class RemoteCancellationRunner implements ProcessRunner {
    public constructor(
        private readonly transcription: TranscriptionClient,
        private readonly translation: TranslationClient,
        private readonly files: FileManagerClient,
    ) {}

    /**
     * Runs the job.
     *
     * @param process - The job.
     * @returns How it went.
     */
    public async run(process: ProcessQueue): Promise<ProcessOutcome> {
        const details = process.details as unknown as RemoteCancellationDetails;

        try {
            if (details.transcriptionUuid) await this.transcription.cancel(details.transcriptionUuid);
            if (details.translationUuid) await this.translation.cancel(details.translationUuid);

            for (const translationUuid of details.translationUuids ?? []) await this.translation.cancel(translationUuid);

            for (const grant of details.grantUuids ?? []) await this.files.revokeGrant(grant);
        } catch (error) {
            const rounds = (details.rounds ?? 0) + 1;
            const failure = error instanceof Error ? error : new Error(String(error));
            const wait = ROUND_WAITS_MS[rounds - 1];
            const newDetails: RemoteCancellationDetails = { ...details, rounds };

            if (wait === undefined) return { id: process.id, result: "failed", reason: `the other services could not be told after ${rounds} rounds`, error: failure, newDetails };

            return { id: process.id, result: "notYet", reason: `round ${rounds} failed: ${failure.message}`, retryAfterMs: wait, newDetails };
        }

        return { id: process.id, result: "succeeded", reason: "the other services were told" };
    }
}
