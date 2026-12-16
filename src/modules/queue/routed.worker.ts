import type { ProcessQueue, ProcessType } from "@prisma/client";
import { BaseWorker } from "./base.worker";
import type { ProcessOutcome, ProcessRoutes } from "../../types/queue/process-queue.types";

/**
 * A worker whose work is a table: which kinds it runs, what runs each one, and
 * how many of each at once.
 *
 * {@link BaseWorker} claims, leases, retries and shuts down; this only answers
 * "who runs this row". A subclass declares {@link routes} once, and that one
 * declaration is both what it claims and what it dispatches to, so the two can
 * never disagree. Adding a kind of work is one new runner and one new route.
 */
export abstract class RoutedWorker extends BaseWorker {
    /**
     * Every kind of work this worker runs.
     *
     * Read in the constructor of the subclass, so it is the complete and only
     * statement of what the worker does.
     */
    protected abstract readonly routes: ProcessRoutes;

    /**
     * How many of each kind run at once, straight from {@link routes}.
     *
     * @returns The concurrency of every routed kind.
     */
    protected get concurrency(): Readonly<Partial<Record<ProcessType, number>>> {
        return Object.fromEntries(
            Object.entries(this.routes).map(([type, route]) => [type, route?.concurrency ?? 0]),
        );
    }

    /**
     * The kinds a route says its runs may queue.
     *
     * @param type - The kind that finished.
     * @returns The kinds of its route's `feeds`.
     */
    protected override kindsFedBy(type: ProcessType): readonly ProcessType[] {
        return this.routes[type]?.feeds ?? [];
    }

    /**
     * Hands one claimed process to the runner its kind is routed to.
     *
     * @param process - The claimed process.
     * @returns How it went, or a cancellation when nothing here runs its kind.
     */
    protected async runOne(process: ProcessQueue, signal?: AbortSignal): Promise<ProcessOutcome> {
        const route = this.routes[process.type];

        if (!route) {
            return { id: process.id, result: "failed", error: new Error(`Nothing here runs ${process.type}: the worker is not configured for it`) };
        }

        return await route.runner.run(process, signal);
    }
}
