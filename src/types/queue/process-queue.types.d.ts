import type { Prisma, ProcessQueue, ProcessStatus, ProcessType } from "@prisma/client";
import type { ProcessDetails } from "./process-details.types";

/** Optional settings applied to a process when it is queued. */
export interface EnqueueOptions {
    /** Claim order. Lower values are claimed first. Defaults to 100. */
    priority?: number;

    /** Earliest instant the process may be claimed. Defaults to now, by the database's clock. */
    availableAt?: Date;
    /** How long from now, by the database clock, before the process may be claimed; wins over `availableAt`. */
    delayMs?: number;
}

/** What to write to a process row once its run has finished. */
export interface ProcessUpdate {
    id: number;
    status: ProcessStatus;
    /** Attempt count after accounting for the run that just finished. */
    attempts: number;
    /** Replaces the payload, which carries progress and the reason of the run. */
    details?: ProcessDetails;
    /** Earliest instant the process may run again. */
    availableAt?: Date;
    /** How long from now, by the database clock, before the process may run again; wins over `availableAt`. */
    delayMs?: number;
    /** Error of the last run, as a single line. Null clears it. */
    lastError?: string | null;
}

/**
 * How a run ended, in the words of the worker.
 *
 * The distinction that matters is between failing and waiting: `notYet` and
 * `missingInfo` mean the work could not proceed yet, not that it went wrong, so
 * neither burns an attempt against the retry ceiling.
 */
export type ProcessOutcomeResult =
    /** Done. */
    | "succeeded"
    /** Went wrong. Retried until the ceiling, then given up on. */
    | "failed"
    /** Went wrong in a way worth trying again soon, such as a rate limit. Spends an attempt like `failed`, so it also ends at the ceiling. */
    | "retry"
    /** A dependency is not ready. Returned to the queue without cost. */
    | "notYet"
    /** Something it needs does not exist yet, and has been requested. */
    | "missingInfo"
    /** Superseded by later work, so no longer worth doing. */
    | "canceled"
    /**
     * Deliberately not done, and right not to be.
     *
     * Told apart from every other ending on purpose. A record that was deleted
     * before its job ran is not a failure, is not something that is
     * missing, and is not work that was overtaken: it is work answered by
     * deciding not to do it, and why is written on the row.
     */
    | "skipped";

/** What a worker reports back about one process it ran. */
export interface ProcessOutcome {
    id: number;
    result: ProcessOutcomeResult;
    /** Replaces the payload when the work carries progress forward. */
    newDetails?: ProcessDetails;
    /** What went wrong, when something did. Written onto the row, not only logged. */
    error?: Error;
    /**
     * How the outcome was classified, when a classifier decided rather than the
     * error speaking for itself. Kept apart from the error so the error keeps
     * its class.
     */
    reason?: string;
    /**
     * With `notYet`: wait this long, with some jitter, instead of the growing
     * backoff, and do not count the wait towards giving up. For a system that
     * said it is busy and when to come back.
     */
    retryAfterMs?: number;
}

/**
 * A process that has finished, with what came of it.
 *
 * The row travels with the outcome because results no longer arrive in the
 * order they were started: several run at once, and whichever finishes first is
 * the one written back.
 */
export interface FinishedProcess {
    process: ProcessQueue;
    outcome: ProcessOutcome;
    /** When it started, for the line that says how long it took. */
    startedAt: number;
}

/** Where a process lands once its run is accounted for. */
export interface ProcessTransition {
    status: ProcessStatus;
    /** Attempts spent, which waiting does not increase. */
    attempts: number;
}

/**
 * Something that runs one kind of work.
 *
 * A worker knows which runner answers which kind and nothing else about any of
 * them, so a new kind of work is a new runner plus one route, never a change
 * to the loop that claims it.
 */
export interface ProcessRunner {
    /**
     * Runs one process.
     *
     * @param process - The claimed process.
     * @param signal - Aborted when the process ran past the maximum runtime of its kind: work that can stop should.
     * @returns How it went.
     */
    run(process: ProcessQueue, signal?: AbortSignal): Promise<ProcessOutcome>;
}

/** How a worker answers one kind of work. */
export interface ProcessRoute {
    /** What runs it. */
    runner: ProcessRunner;
    /** How many of it run at once. Zero leaves it queued and unclaimed. */
    concurrency: number;
    /**
     * The kinds of work a run of it may queue, which the worker looks for again
     * as soon as it finishes rather than at its next look at the queue.
     */
    feeds?: readonly ProcessType[];
}

/** Every kind of work a worker runs, and how. */
export type ProcessRoutes = Readonly<Partial<Record<ProcessType, ProcessRoute>>>;

/** Room for one kind of work in a claim of several kinds at once. */
export interface ClaimRoom {
    /** The kind of work. */
    type: ProcessType;
    /** How many of it may be claimed. */
    limit: number;
    /** A further condition its candidates must satisfy, as SQL over the row aliased `candidate`. */
    condition: Prisma.Sql;
}
