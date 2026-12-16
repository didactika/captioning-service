import type { Prisma, ProcessStatus, ProcessType } from "@prisma/client";
import type { ProcessDetails } from "./process-details.types";

/**
 * A unit of background work: what to do, and how it went.
 *
 * Splitting a long job into these is what makes it resumable — a failure costs
 * one process, not the whole job — and what lets several worker replicas
 * share the load without stepping on each other.
 *
 * The fields after `attempts` belong to the queue rather than to the work: they
 * are how a row is deduplicated, ordered, held and explained, and none of them
 * says anything about this service. Everything that does is in `details`.
 */
export interface IProcessQueue {
    id?: number;
    type: ProcessType;
    status: ProcessStatus;
    /**
     * Payload of the process.
     *
     * Typed as the union so a caller hands over a well formed payload while the
     * column stays plain JSON, which is what the Prisma delegate expects.
     * Reading one back is narrowed by the type — see `ProcessQueueService.detailsOf`.
     */
    details: ProcessDetails | Prisma.JsonValue;
    /** Claim order. Lower goes first. */
    priority?: number;
    /** Times the process has been tried. Retries stop at the ceiling of its worker. */
    attempts?: number;

    /** What makes two pieces of work the same. Unique, and null when it has no identity. */
    dedupeKey?: string | null;
    /** The instant it may next be claimed. */
    availableAt?: Date;
    /** Which worker holds it, and when that worker last said so. */
    lockedBy?: string | null;
    lockedAt?: Date | null;
    /** Error of the last run, as a single line. */
    lastError?: string | null;

    readonly createdAt?: Date;
    readonly updatedAt?: Date;
}
