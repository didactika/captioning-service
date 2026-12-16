import { Injectable, Logger } from "@nestjs/common";
import type { ProcessQueue } from "@prisma/client";
import Failures from "../captionings/failures";
import { ServiceError } from "../clients/service.error";
import { EventOutbox } from "../events/event-outbox";
import { FILE_WAIT_MS } from "./file-availability";
import type { FailureStage } from "../../types/captionings/failure.types";
import type { CaptioningJobDetails } from "../../types/queue/process-details.types";
import type { ServiceVerdict } from "../../types/work/service-outcomes.types";

/** How long a job waits when the other service is busy. */
const BUSY_WAIT_MS = 5_000;

/** How long a job waits when the other service does not accept the key of this one. */
const DENIED_WAIT_MS = 60_000;

/** How often, at most, the same service is reported as not accepting the key of this one. */
const ALERT_EVERY_MS = 15 * 60_000;

/**
 * Decides what a job does about an error of another service: wait when it is
 * busy (`408`, `425`, `429`, `503`); wait and alert the operators with
 * `notification_generated` (`service_access_denied`) when it does not accept
 * the key of this service (`401`, `403`), since only a person can mend it and
 * the deadline of the captioning ends it; wait when the file manager answers
 * that the file is not available yet (`409 file_not_available`: its events
 * end the captioning if the file failed or expired); try again, spending an
 * attempt, when it failed or did not answer; and fail when the request is not
 * acceptable or what it is about does not exist, with
 * `file_manager_file_deleted` for a file that was deleted (`410`). Every failure is named by the stage of the
 * job, or of the service that answered: `<stage>_not_found`, `<stage>_rejected`,
 * `<stage>_unavailable`.
 */
@Injectable()
export class ServiceOutcomes {
    private readonly logger = new Logger(ServiceOutcomes.name);

    private readonly alertedAt = new Map<string, number>();

    public constructor(private readonly outbox: EventOutbox) {}

    /**
     * The verdict on an error.
     *
     * @param process - The job.
     * @param error - What went wrong.
     * @param stage - The stage the job works for; the stage of the service that answered when left out.
     * @returns What to do.
     */
    public async judge(process: ProcessQueue, error: unknown, stage?: FailureStage): Promise<ServiceVerdict> {
        const details = process.details as unknown as CaptioningJobDetails;

        if (!(error instanceof ServiceError)) {
            return { action: "retry", outcome: { id: process.id, result: "retry", error: error instanceof Error ? error : new Error(String(error)), newDetails: { ...details, failureCode: Failures.of("captioning", "internal_error", "").reason_code } } };
        }

        const at = stage ?? Failures.stageOf(error.service);

        if (error.kind === "busy") return { action: "wait", outcome: { id: process.id, result: "notYet", reason: `${error.service} is busy (${error.status})`, retryAfterMs: BUSY_WAIT_MS } };

        if (error.kind === "denied") {
            await this.alert(process, error);

            return { action: "wait", outcome: { id: process.id, result: "notYet", reason: `${error.service} does not accept the key of this service (${error.status})`, retryAfterMs: DENIED_WAIT_MS } };
        }

        if (error.code === "file_not_available") return { action: "wait", outcome: { id: process.id, result: "notYet", reason: "the file manager says the file is not available yet", retryAfterMs: FILE_WAIT_MS } };
        if (error.code === "file_deleted") return { action: "fail", failure: Failures.ofFile("deleted", null) };
        if (error.code === "no_audio") return { action: "fail", failure: Failures.of("file_manager", "no_audio", "No rendition of the file has audio.", false) };
        if (error.kind === "missing") return { action: "fail", failure: Failures.of(at, ServiceOutcomes.missing(at, error.service), error.message, false) };
        if (error.kind === "rejected") return { action: "fail", failure: Failures.of(at, "rejected", `${error.code}: ${error.message}`, false) };

        return { action: "retry", outcome: { id: process.id, result: "retry", reason: error.code, error, newDetails: { ...details, failureCode: Failures.of(at, "unavailable", "").reason_code } } };
    }

    /**
     * What is missing, said from the stage: `file_not_found` when storing a
     * track finds no file, `not_found` when the other service is the one of the stage.
     *
     * @param stage - The stage of the job.
     * @param service - The service that answered.
     * @returns The cause.
     */
    private static missing(stage: FailureStage, service: string): string {
        if (service === "file-manager") return stage === "file_manager" ? "not_found" : "file_not_found";

        return Failures.stageOf(service) === stage ? "not_found" : `${Failures.stageOf(service)}_not_found`;
    }

    /**
     * Tells the operators that a service does not accept the key of this one, at most every fifteen minutes per service and process.
     *
     * @param process - The job that met it.
     * @param error - The answer.
     */
    private async alert(process: ProcessQueue, error: ServiceError): Promise<void> {
        const last = this.alertedAt.get(error.service) ?? 0;

        if (Date.now() - last < ALERT_EVERY_MS) return;

        this.alertedAt.set(error.service, Date.now());
        this.logger.error(`${error.service} answered ${error.status} to ${process.type}: its key for this service is missing, wrong or lacks a scope`);

        try {
            await this.outbox.recordAlone([{
                name: "notification_generated",
                body: { notification: { kind: "service_access_denied", severity: "error", details_version: 1, details: { service: error.service, status: error.status, code: error.code, job_type: process.type } } },
            }]);
        } catch (failure) {
            this.logger.warn(`Could not record the alert: ${failure instanceof Error ? failure.message : String(failure)}`);
        }
    }
}
