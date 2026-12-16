import { Logger } from "@nestjs/common";
import { Prisma, ProcessStatus, type ProcessQueue, type ProcessType } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { ProcessQueueService } from "./process-queue.service";
import RetryBackoffUtils from "../../shared/utils/retry-backoff.utils";
import type {
    FinishedProcess,
    ProcessOutcome,
    ProcessTransition,
    ProcessUpdate,
} from "../../types/queue/process-queue.types";
import type { ProcessDetails } from "../../types/queue/process-details.types";

/**
 * Long running process that drains one kind of work from the queue.
 *
 * Workers are independent OS processes, one per deployment, so they scale and
 * fail on their own. They share the database, and safety between replicas comes
 * from claiming rows atomically rather than from coordinating: two replicas can
 * run the same worker and will never pick up the same process.
 *
 * A subclass says what it processes and how; everything else — claiming,
 * retrying, extending the lease, shutting down cleanly — happens here.
 */
export abstract class BaseWorker {
    /** Name used in logs. */
    protected abstract readonly name: string;

    /**
     * How many of each kind of work this worker runs at once.
     *
     * A number per kind rather than one for the worker, because the kinds
     * are not alike: a job that waits on the network can have a dozen in the
     * air together, while a job that is a handful of statements would only make
     * the database run a dozen of them at once. One shared number has to be low
     * enough for the heaviest kind, which leaves the light ones queueing
     * behind work they have nothing to do with.
     *
     * What keeps this safe is that the claim carries the ordering: a piece
     * of work whose parent is still waiting is not claimable, whichever
     * kind it is and however much room there is for it.
     */
    protected abstract readonly concurrency: Readonly<Partial<Record<ProcessType, number>>>;

    /** Attempts a process gets before it is given up on. */
    protected abstract readonly maxAttempts: number;

    /**
     * How many times a process may wait for something before it is given up
     * on.
     *
     * Waiting is not failing, so it costs no attempt: a record whose parent
     * is on its way should not be given up on for being early. But something
     * that is not coming never arrives, and without a ceiling the two are the
     * same thing — a dependency that will never arrive would be checked, found
     * missing and checked again for ever.
     */
    protected readonly maxWaits: number = 10;

    /** The first wait after the queue empties. */
    protected abstract readonly minIntervalMs: number;

    /** The longest the worker waits between looks when it finds nothing. */
    protected abstract readonly maxIntervalMs: number;

    /**
     * Kinds of work this worker drains.
     *
     * @returns The kinds it has room for.
     */
    protected get processTypes(): readonly ProcessType[] {
        return Object.keys(this.concurrency) as ProcessType[];
    }

    /** True once a shutdown signal has been received. */
    private shuttingDown = false;

    /** The pass currently in flight, so shutdown can wait for it. */
    private currentPass: Promise<number> | null = null;

    /** Processes this worker is holding right now. */
    private held: number[] = [];

    /** Keeps the leases of the held processes from expiring while they run. */
    private leaseTimer: NodeJS.Timeout | null = null;

    /** When expired leases were last swept up. */
    private lastLeaseSweepAt = 0;

    protected readonly logger: Logger;

    /**
     * Who this replica is, written onto every lease it takes.
     *
     * Host and process together, because two replicas of the same worker on the
     * same node are ordinary and a shared name would let one refresh the lease
     * of the other.
     */
    protected readonly workerId = `${this.constructor.name}@${hostname()}#${process.pid}:${randomUUID().slice(0, 8)}`;

    protected constructor(protected readonly queue: ProcessQueueService) {
        this.logger = new Logger(this.constructor.name);
    }

    /**
     * Runs one claimed process.
     *
     * Called for every process independently, and several are in flight at once.
     * A subclass reports a failure as an outcome rather than throwing, so that
     * one dependency that cannot be reached does not disturb the others.
     *
     * @param process - A process this worker claimed.
     * @returns How it went.
     */
    protected abstract runOne(process: ProcessQueue): Promise<ProcessOutcome>;

    /**
     * Starts the worker and blocks until it is asked to stop.
     *
     * @returns Resolves when the loop has stopped.
     */
    public async start(): Promise<void> {
        this.listenForShutdown();

        this.logger.log(`Started, polling from ${this.minIntervalMs}ms up to ${this.maxIntervalMs}ms`);

        await this.recoverExpiredLeases();

        this.lastLeaseSweepAt = Date.now();

        let wait = this.minIntervalMs;

        while (!this.shuttingDown) {
            this.currentPass = this.pass();

            const completed = await this.currentPass;

            this.currentPass = null;

            await this.reclaimExpiredLeasesIfDue();
            await this.runPeriodicWork();

            if (completed > 0) {
                wait = this.minIntervalMs;

                continue;
            }

            if (this.shuttingDown) break;

            await this.sleep(wait);

            wait = Math.min(wait * 2, this.maxIntervalMs);
        }
    }

    /**
     * Anything the worker does between passes rather than in answer to a
     * process. Nothing by default.
     *
     * @returns Resolves once the between-passes work is done.
     */
    protected async onIdle(): Promise<void> {
    }

    /**
     * A further condition a row must satisfy before this worker claims it.
     *
     * Nothing by default. A worker whose work has an order of its own overrides
     * this, and what it returns is evaluated inside the claim, so the rule holds
     * however many replicas are running rather than only within one of them.
     * The row under consideration is aliased `candidate`, and its payload is the
     * worker's own to read.
     *
     * Asked once per kind, because the claim asks for one kind at a time and
     * a worker may hold kinds whose order is decided by different things: work
     * on one record is ordered within that record, and other work by whatever
     * it depends on.
     *
     * @param type - The kind of work about to be claimed.
     * @returns The condition, as SQL.
     */
    protected claimCondition(_type: ProcessType): Prisma.Sql {
        return Prisma.sql`TRUE`;
    }

    /** How long a claimed process may sit with its lease untouched. */
    protected get leaseExpiryMs(): number {
        return Math.max(this.maxIntervalMs * 10, 5 * 60 * 1000);
    }

    /**
     * How long a shutdown gives the work in flight to finish before the rows it
     * holds are handed back to the queue.
     *
     * Short on purpose: work that finishes inside the window is written back
     * properly, and work that does not was going to be cut off by the
     * orchestrator regardless.
     */
    protected get shutdownGraceMs(): number {
        return 10_000;
    }

    /**
     * Keeps every kind of work running up to its own number at once, topping up
     * the moment one finishes, and looking again at the queue every
     * {@link BaseWorker.refillMs} while work runs.
     *
     * Not a batch: claiming several, waiting for all of them and marking them
     * together lets the slowest decide how long every other one stays claimed.
     * Here a finished process is written back on its own and its slot is filled
     * at once, so a long one costs only itself. Nor does a long one keep the
     * others from starting: work that arrives, or kinds that have room, are
     * claimed on the next look even while it runs, and the periodic work and
     * the recovery of expired leases go on during long passes too.
     *
     * @returns How many processes the pass got through. Zero means the queue was
     *          empty, which is what tells the loop to wait before looking again.
     */
    private async pass(): Promise<number> {
        const running = new Map<number, Promise<FinishedProcess>>();
        const runningKinds = new Map<number, ProcessType>();
        let completed = 0;

        try {
            for (;;) {
                if (!this.shuttingDown) {
                    for (const process of await this.claimWhatThereIsRoomFor(runningKinds)) {
                        this.hold(process.id);
                        runningKinds.set(process.id, process.type);
                        running.set(process.id, this.runTracked(process));
                    }
                }

                if (running.size === 0) break;

                const finished = await this.firstOf(running);

                if (!finished) {
                    await this.reclaimExpiredLeasesIfDue();
                    await this.runPeriodicWork();

                    continue;
                }

                running.delete(finished.process.id);
                runningKinds.delete(finished.process.id);
                this.letGo(finished.process.id);

                await this.settle(finished, running.size);
                await this.reclaimExpiredLeasesIfDue();

                completed += 1;
            }

            return completed;
        } catch (error) {
            this.logger.error("Pass failed", error instanceof Error ? error.stack : String(error));

            return completed + await this.drain(running);
        }
    }

    /**
     * Waits for whatever is still in flight and writes each one back.
     *
     * @param running - What is still in flight.
     * @returns How many of them finished.
     */
    private async drain(running: Map<number, Promise<FinishedProcess>>): Promise<number> {
        const finished = await Promise.all(running.values());

        for (const one of finished) {
            this.letGo(one.process.id);

            try {
                await this.settle(one, 0);
            } catch (error) {
                this.logger.error(
                    `Could not write back #${one.process.id}`,
                    error instanceof Error ? error.stack : String(error),
                );
            }
        }

        return finished.length;
    }

    /**
     * Claims what there is room for, kind by kind.
     *
     * A kind already at its number is not asked for at all, so a worker whose
     * heavy work is full still picks up the light work beside it.
     *
     * @param runningKinds - What each process now running is.
     * @returns The processes claimed, of every kind that had room.
     */
    private async claimWhatThereIsRoomFor(
        runningKinds: ReadonlyMap<number, ProcessType>,
    ): Promise<ProcessQueue[]> {
        const inFlight = new Map<ProcessType, number>();

        for (const kind of runningKinds.values()) {
            inFlight.set(kind, (inFlight.get(kind) ?? 0) + 1);
        }

        const claimed: ProcessQueue[] = [];

        for (const [kind, room] of Object.entries(this.concurrency)) {
            const type = kind as ProcessType;
            const free = (room ?? 0) - (inFlight.get(type) ?? 0);

            if (free <= 0) continue;

            claimed.push(...await this.queue.claim(
                [type],
                free,
                this.workerId,
                this.claimCondition(type),
            ));
        }

        return claimed;
    }

    /**
     * Runs one process, timing it and keeping it attached to its own outcome.
     *
     * @param process - The process to run.
     * @returns The process, how it went, and when it started.
     */
    private async runTracked(process: ProcessQueue): Promise<FinishedProcess> {
        const startedAt = Date.now();

        try {
            return { process, outcome: await this.runOne(process), startedAt };
        } catch (error) {
            return {
                process,
                outcome: {
                    id: process.id,
                    result: "failed",
                    error: error instanceof Error ? error : new Error(String(error)),
                },
                startedAt,
            };
        }
    }

    /**
     * Writes one finished process back and says how it went.
     *
     * @param finished - The process and its outcome.
     * @param stillRunning - How many others are still in flight.
     * @returns Resolves once the process is no longer PROCESSING.
     */
    private async settle(finished: FinishedProcess, stillRunning: number): Promise<void> {
        await this.saveResult(finished.process, this.buildProcessUpdate(finished.process, finished.outcome));

        const seconds = ((Date.now() - finished.startedAt) / 1000).toFixed(1);
        const waiting = await this.queue.countByType(this.processTypes);

        this.logger.log(
            `${finished.process.type} #${finished.process.id} — ${finished.outcome.result} `
            + `in ${seconds}s · ${stillRunning} running · ${waiting} left`,
        );

        this.explainProblem(finished);
    }

    /** Persists an outcome. A specialised worker may write a domain event in the same transaction. */
    protected async saveResult(_process: ProcessQueue, update: ProcessUpdate): Promise<void> {
        await this.queue.saveResults([update]);
    }

    /**
     * Says why a process did not get through.
     *
     * Nothing is printed for work that got through, or for work that is merely
     * waiting on a dependency: waiting is not failing, and a line for it would
     * bury the ones that are.
     *
     * @param finished - The process that finished.
     */
    private explainProblem(finished: FinishedProcess): void {
        const { outcome } = finished;

        if (outcome.result === "succeeded" || outcome.result === "notYet") return;

        if (outcome.result === "skipped") {
            this.logger.debug(
                `${finished.process.type} #${finished.process.id} skipped: ${outcome.reason ?? "no reason given"}`,
            );

            return;
        }

        const why = [
            outcome.error ? `${outcome.error.name}: ${outcome.error.message}` : "",
            outcome.reason ?? "",
        ].filter((part) => part.length > 0).join(" — ") || "no reason reported";

        const line = `${finished.process.type} #${finished.process.id} ${outcome.result}: ${why}`;

        if (outcome.result === "failed" || outcome.result === "retry") this.logger.error(line);
        else this.logger.warn(line);
    }

    /**
     * Builds what to write to the row of a process that has finished.
     *
     * `lastError` is always set, as a value or as null, so a row never keeps the
     * explanation of a run it has already left behind. The classification goes
     * to `details.lastReason`, which is also where a cancellation says why.
     *
     * @param process - The process as it was claimed.
     * @param outcome - What the subclass reported.
     * @returns What to write to the row.
     */
    private buildProcessUpdate(process: ProcessQueue, outcome: ProcessOutcome): ProcessUpdate {
        const next = this.resolveTransition(process, outcome);

        const details = {
            ...(outcome.newDetails ?? process.details as unknown as ProcessDetails),
        } as ProcessDetails;

        delete details.lastReason;
        delete details.skippedReason;

        if (outcome.result === "notYet") details.waits = (details.waits ?? 0) + 1;
        else delete details.waits;

        if (outcome.result === "skipped" && outcome.reason) {
            details.skippedReason = outcome.reason;
        }

        const explains = next.status === ProcessStatus.CANCELED
            || outcome.result === "failed"
            || outcome.result === "retry";

        if (explains && outcome.reason) details.lastReason = outcome.reason;

        const update: ProcessUpdate = {
            id: process.id,
            status: next.status,
            attempts: next.attempts,
            details,
            lastError: null,
        };

        if (outcome.result === "notYet") return this.waitingUpdate(update, details, outcome);

        if (outcome.result !== "failed" && outcome.result !== "retry") return update;

        const willRunAgain = next.status === ProcessStatus.RETRYING
            || next.status === ProcessStatus.PENDING;

        return {
            ...update,
            ...(willRunAgain ? { availableAt: RetryBackoffUtils.nextAttemptAt(next.attempts) } : {}),
            lastError: `${outcome.error?.name ?? "UnreportedFailure"}: `
                + (outcome.error?.message
                    ?? "The worker reported a failure without saying what went wrong."),
        };
    }

    /**
     * Where a process that is waiting for something lands.
     *
     * It comes back later rather than at once, because whatever it is waiting
     * for does not arrive faster for being asked again immediately, and a
     * process that asks in a tight loop keeps a worker and the system it asks busy
     * doing nothing.
     *
     * Once it has waited as often as it is allowed to, it is given up on and
     * says what it was waiting for.
     *
     * @param update - What has been decided so far.
     * @param details - The payload, carrying how many times it has waited.
     * @param outcome - What the subclass reported.
     * @returns What to write to the row.
     */
    private waitingUpdate(
        update: ProcessUpdate,
        details: ProcessDetails & { waits?: number },
        outcome: ProcessOutcome,
    ): ProcessUpdate {
        if (outcome.retryAfterMs !== undefined) {
            delete details.waits;

            return { ...update, details, availableAt: new Date(Date.now() + Math.round(outcome.retryAfterMs * (1 + Math.random() / 2))) };
        }

        const waits = details.waits ?? 1;

        if (waits > this.maxWaits) {
            details.skippedReason = outcome.reason
                ? `gave up after waiting ${waits} times: ${outcome.reason}`
                : `gave up after waiting ${waits} times`;

            delete details.waits;

            return { ...update, status: ProcessStatus.SKIPPED, details };
        }

        return { ...update, availableAt: RetryBackoffUtils.nextAttemptAt(waits) };
    }

    /**
     * Decides where a process lands, and whether the attempt counted.
     *
     * Waiting is not failing: `notYet` and `missingInfo` leave the counter
     * alone, so a process blocked on a dependency is never exhausted by waiting
     * for it. `retry` and `failed` both spend an attempt, and the last one
     * allowed ends the process in FAILED.
     *
     * @param process - The process as it was claimed.
     * @param outcome - What the subclass reported.
     * @returns The status to store and the attempt count to store with it.
     */
    private resolveTransition(process: ProcessQueue, outcome: ProcessOutcome): ProcessTransition {
        const spent = process.attempts + 1;

        switch (outcome.result) {
            case "succeeded":
                return { status: ProcessStatus.COMPLETED, attempts: spent };
            case "canceled":
                return { status: ProcessStatus.CANCELED, attempts: process.attempts };
            case "skipped":
                return { status: ProcessStatus.SKIPPED, attempts: process.attempts };
            case "missingInfo":
                return { status: ProcessStatus.MISSING_INFORMATION, attempts: process.attempts };
            case "notYet":
                return { status: ProcessStatus.PENDING, attempts: process.attempts };
            case "retry":
            default:
                return spent < this.maxAttempts
                    ? { status: ProcessStatus.RETRYING, attempts: spent }
                    : { status: ProcessStatus.FAILED, attempts: spent };
        }
    }

    /**
     * Takes hold of a claimed process and starts extending its lease.
     *
     * A claimed row is recovered once its lease has sat untouched for
     * {@link BaseWorker.leaseExpiryMs}, and a long job takes far longer than that. Extending the lease is what separates
     * slow from dead.
     *
     * @param id - Process this worker is now running.
     */
    private hold(id: number): void {
        this.held.push(id);

        if (this.leaseTimer) return;

        this.leaseTimer = setInterval(() => {
            void this.extendHeldLeases();
        }, Math.max(1_000, Math.floor(this.leaseExpiryMs / 3)));

        this.leaseTimer.unref?.();
    }

    /**
     * Lets go of one process, stopping the timer once nothing is left to hold.
     *
     * @param id - The process that is no longer running.
     */
    private letGo(id: number): void {
        this.held = this.held.filter((held) => held !== id);

        if (this.held.length > 0 || !this.leaseTimer) return;

        clearInterval(this.leaseTimer);
        this.leaseTimer = null;
    }

    /**
     * Says the held processes are still being worked on.
     *
     * A failure here is swallowed: missing one costs at worst reclaiming a lease early,
     * while throwing would take down a pass that is working fine.
     *
     * @returns Resolves once the leases are extended, or the attempt failed.
     */
    private async extendHeldLeases(): Promise<void> {
        if (this.held.length === 0) return;

        try {
            await this.queue.extendLease(this.held, this.workerId);
        } catch {
            return;
        }
    }

    /**
     * Returns to the queue the work a dead replica left claimed, when enough time has passed.
     *
     * Called from inside the pass and not only between passes: a pass runs until
     * the queue is empty, so a long burst of work is one pass, and a check that
     * only happened between them would not happen for hours.
     *
     * @returns Resolves once expired leases have been reclaimed, or once it is decided none are due.
     */
    private async reclaimExpiredLeasesIfDue(): Promise<void> {
        if (this.shuttingDown) return;
        if (Date.now() - this.lastLeaseSweepAt < this.leaseExpiryMs) return;

        this.lastLeaseSweepAt = Date.now();

        await this.recoverExpiredLeases();
    }

    /**
     * Returns processes whose lease expired to the queue.
     *
     * @returns Resolves once they are pending again.
     */
    private async recoverExpiredLeases(): Promise<void> {
        const expiredBefore = new Date(Date.now() - this.leaseExpiryMs);
        const recovered = await this.queue.recoverExpiredLeases(this.processTypes, expiredBefore);

        if (recovered > 0) this.logger.warn(`Recovered ${recovered} process(es) whose lease had expired`);
    }

    /**
     * Runs the between-passes work of the subclass, containing its failures.
     *
     * @returns Resolves once it is done, or once it has failed.
     */
    private async runPeriodicWork(): Promise<void> {
        if (this.shuttingDown) return;

        try {
            await this.onIdle();
        } catch (error) {
            this.logger.error(
                "Periodic work failed",
                error instanceof Error ? error.stack : String(error),
            );
        }
    }

    /**
     * Stops the loop on the first termination signal, handing back whatever is
     * still held so the next worker finds it waiting.
     */
    private listenForShutdown(): void {
        const stop = (signal: string): void => {
            if (this.shuttingDown) return;

            this.shuttingDown = true;

            this.logger.log(`Received ${signal}, finishing the work in flight`);

            void this.handBackWorkInFlight();
        };

        process.on("SIGTERM", () => stop("SIGTERM"));
        process.on("SIGINT", () => stop("SIGINT"));
    }

    /**
     * Gives the work in flight a moment to finish, then hands back whatever is
     * still claimed.
     *
     * The wait is bounded, and that is the point of it: a pass runs until the
     * queue is empty and a single process can outlast any grace period, so
     * waiting for the pass means being killed part way through it.
     *
     * @returns Resolves once nothing is left claimed by this worker.
     */
    protected async handBackWorkInFlight(): Promise<void> {
        let grace: NodeJS.Timeout | undefined;

        await Promise.race([
            this.currentPass?.catch(() => undefined) ?? Promise.resolve(),
            new Promise<void>((resolve) => { grace = setTimeout(resolve, this.shutdownGraceMs); }),
        ]);

        if (grace) clearTimeout(grace);

        if (this.leaseTimer) clearInterval(this.leaseTimer);

        this.leaseTimer = null;

        const returned = await this.queue.release(this.held, this.workerId);

        if (returned > 0) this.logger.log(`Returned ${returned} unfinished process(es) to the queue`);

        this.held = [];
    }

    /**
     * Waits between passes.
     *
     * The timer is deliberately not unreferenced: while the worker is waiting
     * for work to appear there is nothing else holding the event loop open, and
     * an unreferenced timer would let the process exit mid-wait without a word.
     *
     * @param ms - Milliseconds to wait.
     * @returns Resolves once the time has passed.
     */
    private sleep(ms: number): Promise<void> {
        return new Promise((resolve) => { setTimeout(resolve, ms); });
    }

    /**
     * How long a pass waits for running work before it looks at the queue
     * again: the shortest poll, at least one second, at most the longest poll.
     *
     * @returns Milliseconds.
     */
    protected get refillMs(): number {
        return Math.min(this.maxIntervalMs, Math.max(this.minIntervalMs, 1000));
    }

    /**
     * The first running process to finish, or nothing when none has finished
     * within {@link BaseWorker.refillMs}.
     *
     * @param running - What is in flight.
     * @returns The finished process, or null.
     */
    private async firstOf(running: Map<number, Promise<FinishedProcess>>): Promise<FinishedProcess | null> {
        let timer: NodeJS.Timeout | undefined;
        const look = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), this.refillMs); });

        try {
            return await Promise.race([...running.values(), look]);
        } finally {
            clearTimeout(timer);
        }
    }
}
