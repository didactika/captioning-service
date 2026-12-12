import type { ProcessQueue } from "@prisma/client";
import { ServiceError } from "../clients/service.error";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { ProcessOutcome } from "../../types/queue/process-queue.types";

/** What a job does about an error of another service. */
export type ServiceVerdict =
    | { readonly action: "wait" | "retry"; readonly outcome: ProcessOutcome }
    | { readonly action: "fail"; readonly code: string; readonly message: string };

/**
 * Decides what a job does about an error of another service: wait when it is
 * busy, try again when it failed or did not answer, and fail the captioning
 * when the request is not acceptable or what it is about does not exist.
 */
export default class ServiceOutcomes {
    /**
     * The verdict on an error.
     *
     * @param process - The job.
     * @param error - What went wrong.
     * @returns What to do.
     */
    public static judge(process: ProcessQueue, error: unknown): ServiceVerdict {
        const details = process.details as unknown as CaptioningJobDetails;

        if (!(error instanceof ServiceError)) {
            return { action: "retry", outcome: { id: process.id, result: "retry", error: error instanceof Error ? error : new Error(String(error)), newDetails: { ...details, failureCode: "service_unavailable" } } };
        }

        if (error.kind === "busy") return { action: "wait", outcome: { id: process.id, result: "notYet", reason: `${error.service} is busy`, retryAfterMs: 5000 } };
        if (error.kind === "missing") return { action: "fail", code: `${error.service.replace("-", "_")}_not_found`, message: error.message };
        if (error.kind === "rejected") return { action: "fail", code: `${error.service.replace("-", "_")}_rejected`, message: `${error.code}: ${error.message}` };

        return { action: "retry", outcome: { id: process.id, result: "retry", reason: error.code, error, newDetails: { ...details, failureCode: `${error.service.replace("-", "_")}_unavailable` } } };
    }
}
