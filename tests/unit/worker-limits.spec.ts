import { ProcessStatus, ProcessType, type ProcessQueue } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { BaseWorker } from "../../src/modules/queue/base.worker";
import type { ProcessQueueService } from "../../src/modules/queue/process-queue.service";
import type { ProcessOutcome, ProcessUpdate } from "../../src/types/queue/process-queue.types";

const [KIND] = Object.values(ProcessType) as ProcessType[];

/** A worker of one kind whose processes always answer what the test says. */
class AnsweringWorker extends BaseWorker {
    protected readonly name = "answering";

    protected readonly concurrency = { [KIND!]: 1 };

    protected readonly maxAttempts = 3;

    protected readonly minIntervalMs = 50;

    protected readonly maxIntervalMs = 100;

    public runs = 0;

    public constructor(queue: ProcessQueueService, private readonly answer: (process: ProcessQueue) => ProcessOutcome) {
        super(queue);
    }

    protected async runOne(process: ProcessQueue, _signal?: AbortSignal): Promise<ProcessOutcome> {
        this.runs += 1;

        return await Promise.resolve(this.answer(process));
    }
}

/**
 * Runs one pass of a worker over one process and returns what it wrote.
 *
 * @param process - The process to hand out.
 * @param answer - What every run answers.
 * @returns The update written and how many times the process ran.
 */
async function onePass(process: ProcessQueue, answer: (process: ProcessQueue) => ProcessOutcome): Promise<{ update: ProcessUpdate | undefined; runs: number }> {
    const pending = [process];
    const written: ProcessUpdate[] = [];
    const queue = {
        claimEach: async (): Promise<ProcessQueue[]> => await Promise.resolve(pending.splice(0)),
        saveMany: async (updates: readonly ProcessUpdate[]): Promise<Set<number>> => { written.push(...updates); return await Promise.resolve(new Set(updates.map((update) => update.id))); },
        countByType: async (): Promise<number> => await Promise.resolve(0),
        extendLease: async (): Promise<number> => await Promise.resolve(0),
        release: async (): Promise<number> => await Promise.resolve(0),
        recoverExpiredLeases: async (): Promise<number> => await Promise.resolve(0),
    } as unknown as ProcessQueueService;
    const worker = new AnsweringWorker(queue, answer);

    await (worker as unknown as { pass(): Promise<number> }).pass();

    return { update: written[0], runs: worker.runs };
}

/**
 * A claimed process.
 *
 * @param attempts - Attempts already spent.
 * @param details - Its payload.
 * @returns The row.
 */
function claimed(attempts: number, details: object = {}): ProcessQueue {
    return {
        id: 7, type: KIND!, status: ProcessStatus.PROCESSING, details, priority: 100, attempts, dedupeKey: null,
        availableAt: new Date(), lockedBy: "answering", lockedAt: new Date(), lastError: null, createdAt: new Date(), updatedAt: new Date(),
    } as unknown as ProcessQueue;
}

describe("the limits of the worker", () => {
    it("fails a process that keeps waiting past the ceiling instead of waiting for ever", async () => {
        const since = new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString();
        const { update } = await onePass(claimed(0, { waits: 500, waitingSince: since }), (process) => ({ id: process.id, result: "notYet", reason: "engine_full", retryAfterMs: 2000 }));

        expect(update).toMatchObject({ status: ProcessStatus.FAILED });
        expect(update?.lastError).toMatch(/^WaitTimeout: gave up after waiting for \d+ minutes: engine_full/);
    });

    it("keeps a waiting process within the ceiling, counting its waits and when they began", async () => {
        const { update } = await onePass(claimed(0), (process) => ({ id: process.id, result: "notYet", retryAfterMs: 2000 }));

        expect(update).toMatchObject({ status: ProcessStatus.PENDING });
        expect(update?.delayMs).toBeGreaterThanOrEqual(2000);
        expect(update?.details).toMatchObject({ waits: 1, waitingSince: expect.any(String) });
    });

    it("does not run again a process whose attempts ran out while it kept stopping its worker", async () => {
        const { update, runs } = await onePass(claimed(3), (process) => ({ id: process.id, result: "succeeded" }));

        expect(runs).toBe(0);
        expect(update).toMatchObject({ status: ProcessStatus.FAILED });
        expect(update?.lastError).toMatch(/^AttemptsExhausted/);
    });
});

describe("the runtime of a process", () => {
    it("gives up on a run that goes past the maximum of its kind, aborting its signal and spending an attempt", async () => {
        let aborted = false;
        const pending = [claimed(0)];
        const written: ProcessUpdate[] = [];
        const queue = {
            claimEach: async (): Promise<ProcessQueue[]> => await Promise.resolve(pending.splice(0)),
            saveMany: async (updates: readonly ProcessUpdate[]): Promise<Set<number>> => { written.push(...updates); return await Promise.resolve(new Set(updates.map((update) => update.id))); },
            countByType: async (): Promise<number> => await Promise.resolve(0),
            extendLease: async (): Promise<number> => await Promise.resolve(0),
            release: async (): Promise<number> => await Promise.resolve(0),
            recoverExpiredLeases: async (): Promise<number> => await Promise.resolve(0),
        } as unknown as ProcessQueueService;

        /** A worker whose only kind may run for 50 ms, and whose process never ends by itself. */
        class StuckWorker extends AnsweringWorker {
            protected override maxRuntimeMsFor(): number | null {
                return 50;
            }

            protected override async runOne(_process: ProcessQueue, signal: AbortSignal): Promise<ProcessOutcome> {
                return await new Promise<ProcessOutcome>((_resolve, reject) => {
                    signal.addEventListener("abort", () => {
                        aborted = true;
                        reject(new Error("stopped"));
                    });
                });
            }
        }

        const worker = new StuckWorker(queue, () => ({ id: 0, result: "succeeded" }));

        await (worker as unknown as { pass(): Promise<number> }).pass();

        expect(aborted).toBe(true);
        expect(written[0]).toMatchObject({ status: ProcessStatus.RETRYING, attempts: 1 });
        expect(written[0]?.lastError).toMatch(/^RuntimeExceeded/);
    });
});
