import { Logger } from "@nestjs/common";
import { Prisma, ProcessStatus, type ProcessQueue, type ProcessType } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { LeaseLostError } from "./lease-lost.error";
import type { ProcessQueueService } from "./process-queue.service";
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

    /**
     * How long a process of this kind may keep waiting (`notYet`), counted from
     * the first wait of its current run of waits, before it is given up on and
     * fails with what it was waiting for. Six hours by default; a kind whose
     * waits are its normal life, such as polling a long remote job, answers
     * null for no ceiling.
     *
     * @param _type - The kind of work.
     * @returns Milliseconds, or null for no ceiling.
     */
    protected maxWaitMsFor(_type: ProcessType): number | null {
        return 6 * 60 * 60 * 1000;
    }

    /**
     * How long one run of a process of this kind may take before it is given
     * up on: its signal is aborted, so work that can stop does, and the run
     * counts as a failed attempt, so a stuck call never holds a slot for ever.
     * No limit by default; a worker sets one per kind.
     *
     * @param _type - The kind of work.
     * @returns Milliseconds, or null for no limit.
     */
    protected maxRuntimeMsFor(_type: ProcessType): number | null {
        return null;
    }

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

    /** True once shutdown has handed back the work in flight: its results are no longer this worker's to write. */
    private abandoned = false;

    /** The last count of waiting work, for the log line; counted at most once a minute. */
    private waitingCount = { at: 0, value: 0 };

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
     * @param signal - Aborted when the process runs past {@link BaseWorker.maxRuntimeMsFor}.
     * @returns How it went.
     */
    protected abstract runOne(process: ProcessQueue, signal: AbortSignal): Promise<ProcessOutcome>;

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
     * The kinds of work a run of this kind may queue: once one finishes, they
     * are looked for again at once, even if the pass found none a moment ago.
     * None by default, which leaves them to the next look at the queue, at
     * most {@link BaseWorker.refillMs} later.
     *
     * @param _type - The kind that finished.
     * @returns The kinds it may have queued.
     */
    protected kindsFedBy(_type: ProcessType): readonly ProcessType[] {
        return [];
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
        const runningKinds = new Map<number, ProcessType>();
        const finished: FinishedProcess[] = [];
        const exhausted = new Map<ProcessType, number>();
        const signal: { wake: (() => void) | null } = { wake: null };
        let completed = 0;
        let lastPeriodicAt = Date.now();

        for (;;) {
            if (!this.shuttingDown) {
                try {
                    for (const process of await this.claimWhatThereIsRoomFor(runningKinds, exhausted)) {
                        this.hold(process.id);
                        runningKinds.set(process.id, process.type);
                        void this.runTracked(process).then((one) => {
                            finished.push(one);
                            signal.wake?.();
                        });
                    }
                } catch (error) {
                    this.logger.error("Claim failed", error instanceof Error ? error.stack : String(error));
                }
            }

            if (this.abandoned || (runningKinds.size === 0 && finished.length === 0)) return completed;

            if (finished.length === 0) await this.waitForFinished(signal);

            const ended = finished.splice(0);

            for (const one of ended) {
                runningKinds.delete(one.process.id);
                this.letGo(one.process.id);

                for (const kind of [one.process.type, ...this.kindsFedBy(one.process.type)]) exhausted.delete(kind);
            }

            completed += await this.settleAll(ended, runningKinds.size);

            await this.reclaimExpiredLeasesIfDue();

            if (Date.now() - lastPeriodicAt >= this.refillMs) {
                lastPeriodicAt = Date.now();
                exhausted.clear();
                await this.runPeriodicWork();
            }
        }
    }

    /**
     * Claims what there is room for, every kind in one statement.
     *
     * A kind already at its number is not asked for at all, so a worker whose
     * heavy work is full still picks up the light work beside it.
     *
     * Nor is a kind that, within this pass, came back with less than it was
     * asked for less than {@link BaseWorker.refillMs} ago: the queue had
     * nothing more of it to give, and asking again after every process that
     * finishes, as the pass would, is one statement per kind per process for
     * nothing. A kind is asked for again as soon as one of its own processes
     * finishes, or one of a kind that feeds it ({@link BaseWorker.kindsFedBy});
     * other work of it that arrives meanwhile is claimed on the next look, at
     * most `refillMs` later.
     *
     * @param runningKinds - What each process now running is.
     * @param exhausted - Until when each kind found empty in this pass is not asked for.
     * @returns The processes claimed, of every kind that had room.
     */
    private async claimWhatThereIsRoomFor(
        runningKinds: ReadonlyMap<number, ProcessType>,
        exhausted: Map<ProcessType, number>,
    ): Promise<ProcessQueue[]> {
        const inFlight = new Map<ProcessType, number>();

        for (const kind of runningKinds.values()) {
            inFlight.set(kind, (inFlight.get(kind) ?? 0) + 1);
        }

        const now = Date.now();
        const rooms = Object.entries(this.concurrency)
            .map(([kind, room]) => ({ type: kind as ProcessType, limit: (room ?? 0) - (inFlight.get(kind as ProcessType) ?? 0) }))
            .filter((room) => room.limit > 0 && (exhausted.get(room.type) ?? 0) <= now)
            .map((room) => ({ ...room, condition: this.claimCondition(room.type) }));
        const claimed = await this.queue.claimEach(rooms, this.workerId);
        const taken = new Map<ProcessType, number>();

        for (const process of claimed) taken.set(process.type, (taken.get(process.type) ?? 0) + 1);

        for (const room of rooms) {
            if ((taken.get(room.type) ?? 0) < room.limit) exhausted.set(room.type, now + this.refillMs);
            else exhausted.delete(room.type);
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

        if (process.attempts >= this.maxAttempts) {
            const error = new Error(`Given up after ${process.attempts} attempts; the last runs stopped their worker before they finished`);

            error.name = "AttemptsExhausted";

            return { process, outcome: { id: process.id, result: "failed", error }, startedAt };
        }

        const controller = new AbortController();
        const limit = this.maxRuntimeMsFor(process.type);
        let timer: NodeJS.Timeout | undefined;

        try {
            const running = this.runOne(process, controller.signal);

            running.catch(() => undefined);

            const outcome = limit === null
                ? await running
                : await Promise.race([
                    running,
                    new Promise<ProcessOutcome>((resolve) => {
                        timer = setTimeout(() => {
                            controller.abort();

                            const error = new Error(`Ran for more than ${limit} ms and was given up on`);

                            error.name = "RuntimeExceeded";
                            resolve({ id: process.id, result: "retry", error });
                        }, limit);
                    }),
                ]);

            return { process, outcome, startedAt };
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
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    /**
     * Writes back the processes that ended while the worker waited: those
     * whose result stands alone in one statement, the others one by one.
     *
     * @param ended - The processes and their outcomes.
     * @param stillRunning - How many others are still in flight.
     * @returns How many were written.
     */
    private async settleAll(ended: readonly FinishedProcess[], stillRunning: number): Promise<number> {
        const together: { finished: FinishedProcess; update: ProcessUpdate }[] = [];
        const alone: { finished: FinishedProcess; update: ProcessUpdate }[] = [];

        for (const finished of ended) {
            const update = this.buildProcessUpdate(finished.process, finished.outcome);
            const shared = this.writtenWithOthers(finished.process, update);

            if (shared) together.push({ finished, update: shared });
            else alone.push({ finished, update });
        }

        let settled = 0;

        if (together.length > 0) {
            try {
                const written = await this.queue.saveMany(together.map((one) => one.update), this.workerId);

                for (const { finished } of together) {
                    if (!written.has(finished.process.id)) {
                        this.logger.warn(`${finished.process.type} #${finished.process.id}: ${new LeaseLostError(finished.process.id).message}`);
                        continue;
                    }

                    settled += 1;
                    await this.report(finished, stillRunning);
                }
            } catch (error) {
                this.logger.error(`Could not write back ${together.map((one) => `#${one.finished.process.id}`).join(", ")}`, error instanceof Error ? error.stack : String(error));
            }
        }

        for (const { finished, update } of alone) {
            try {
                if (await this.settle(finished, update, stillRunning)) settled += 1;
            } catch (error) {
                this.logger.error(`Could not write back #${finished.process.id}`, error instanceof Error ? error.stack : String(error));
            }
        }

        return settled;
    }

    /**
     * The result of a process as it may be written in one statement with the
     * results of others, or null when it has to be written on its own by
     * {@link BaseWorker.saveResult}, for example because it changes other
     * records in the same transaction.
     *
     * @param _process - The process.
     * @param update - What its run decided.
     * @returns The update to write with the others, or null.
     */
    protected writtenWithOthers(_process: ProcessQueue, update: ProcessUpdate): ProcessUpdate | null {
        return update;
    }

    /**
     * Writes one finished process back and says how it went.
     *
     * @param finished - The process and its outcome.
     * @param update - What to write.
     * @param stillRunning - How many others are still in flight.
     * @returns Whether it was written; false when its lease was lost.
     */
    private async settle(finished: FinishedProcess, update: ProcessUpdate, stillRunning: number): Promise<boolean> {
        try {
            await this.saveResult(finished.process, update);
        } catch (error) {
            if (!(error instanceof LeaseLostError)) throw error;

            this.logger.warn(`${finished.process.type} #${finished.process.id}: ${error.message}`);

            return false;
        }

        await this.report(finished, stillRunning);

        return true;
    }

    /**
     * Says how a process that was written back went.
     *
     * @param finished - The process and its outcome.
     * @param stillRunning - How many others are still in flight.
     */
    private async report(finished: FinishedProcess, stillRunning: number): Promise<void> {
        const seconds = ((Date.now() - finished.startedAt) / 1000).toFixed(1);
        const waiting = await this.countWaiting();

        this.logger.log(
            `${finished.process.type} #${finished.process.id} — ${finished.outcome.result} `
            + `in ${seconds}s · ${stillRunning} running · ${waiting} left`,
        );

        this.explainProblem(finished);
    }

    /**
     * How much work is waiting, for the log line: counted at most once a minute,
     * since counting the queue after every process costs a scan of it each time.
     *
     * @returns The last count.
     */
    private async countWaiting(): Promise<number> {
        if (Date.now() - this.waitingCount.at >= 60_000) {
            this.waitingCount = { at: Date.now(), value: await this.queue.countByType(this.processTypes) };
        }

        return this.waitingCount.value;
    }

    /**
     * Persists an outcome, only while this worker still holds the lease of the
     * process. A specialised worker may write a domain event in the same
     * transaction: when the lease was lost, {@link LeaseLostError} rolls it back too.
     *
     * @param _process - The process as it was claimed.
     * @param update - What to write.
     */
    protected async saveResult(_process: ProcessQueue, update: ProcessUpdate): Promise<void> {
        await this.queue.saveResults([update], this.workerId);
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

        if (outcome.result === "notYet") {
            details.waits = (details.waits ?? 0) + 1;
        } else {
            delete details.waits;
            delete details.waitingSince;
        }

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

        if (outcome.result === "notYet") return this.waitingUpdate(process, update, details, outcome);

        if (outcome.result !== "failed" && outcome.result !== "retry") return update;

        const willRunAgain = next.status === ProcessStatus.RETRYING
            || next.status === ProcessStatus.PENDING;

        return {
            ...update,
            ...(willRunAgain ? { delayMs: RetryBackoffUtils.delayMs(next.attempts) } : {}),
            lastError: `${outcome.error?.name ?? "UnreportedFailure"}: `
                + (outcome.error?.message
                    ?? "The worker reported a failure without saying what went wrong."),
        };
    }

    /**
     * Where a process that is waiting for something lands.
     *
     * It comes back later rather than at once, because whatever it is waiting
     * for does not arrive faster for being asked again immediately: after the
     * time the system it waits for asked for (`retryAfterMs`), or after a growing
     * backoff. Every wait counts, and none is endless: past
     * {@link BaseWorker.maxWaitMsFor} since its waits began, or past
     * {@link BaseWorker.maxWaits} waits without a time given, it fails and says
     * what it was waiting for, so the failure reaches whatever it belongs to.
     *
     * @param process - The process as it was claimed.
     * @param update - What has been decided so far.
     * @param details - The payload, carrying how many times and since when it has waited.
     * @param outcome - What the subclass reported.
     * @returns What to write to the row.
     */
    private waitingUpdate(
        process: ProcessQueue,
        update: ProcessUpdate,
        details: ProcessDetails,
        outcome: ProcessOutcome,
    ): ProcessUpdate {
        const since = details.waitingSince ? Date.parse(details.waitingSince) : Date.now();
        const ceiling = this.maxWaitMsFor(process.type);
        const waits = details.waits ?? 1;

        details.waitingSince = new Date(since).toISOString();

        const pastCeiling = ceiling !== null && Date.now() - since > ceiling;
        const tooMany = outcome.retryAfterMs === undefined && waits > this.maxWaits;

        if (pastCeiling || tooMany) {
            const waited = pastCeiling ? `for ${Math.round((Date.now() - since) / 60_000)} minutes` : `${waits} times`;
            const why = `gave up after waiting ${waited}${outcome.reason ? `: ${outcome.reason}` : ""}`;

            details.lastReason = why;
            delete details.waits;
            delete details.waitingSince;

            return { ...update, status: ProcessStatus.FAILED, details, lastError: `WaitTimeout: ${why}` };
        }

        const delayMs = outcome.retryAfterMs !== undefined
            ? Math.round(outcome.retryAfterMs * (1 + Math.random() / 2))
            : RetryBackoffUtils.delayMs(waits);

        return { ...update, details, delayMs };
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
        const recovered = await this.queue.recoverExpiredLeases(this.processTypes, this.leaseExpiryMs);

        if (recovered > 0) this.logger.warn(`Recovered ${recovered} process(es) whose lease had expired; the lost run counts as an attempt`);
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
        this.abandoned = true;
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
     * Waits until a running process finishes, or for {@link BaseWorker.refillMs}
     * at most, so that the pass looks at the queue again even while long work
     * runs. Each process signals its own end once; nothing is attached to the
     * running work on every look.
     *
     * @param signal - Where the finishing process finds how to wake the pass.
     * @returns Resolves on the first of the two.
     */
    private waitForFinished(signal: { wake: (() => void) | null }): Promise<void> {
        return new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
                signal.wake = null;
                resolve();
            }, this.refillMs);

            signal.wake = (): void => {
                clearTimeout(timer);
                signal.wake = null;
                resolve();
            };
        });
    }
}
