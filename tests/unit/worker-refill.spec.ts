import { ProcessStatus, ProcessType, type ProcessQueue } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { BaseWorker } from "../../src/modules/queue/base.worker";
import type { ProcessQueueService } from "../../src/modules/queue/process-queue.service";
import type { ClaimRoom, ProcessOutcome } from "../../src/types/queue/process-queue.types";

const [SLOW, QUICK] = Object.values(ProcessType) as ProcessType[];

/** A worker with one slow kind of work and one quick one, each one at a time. */
class TwoKindsWorker extends BaseWorker {
    protected readonly name = "two-kinds";

    protected readonly concurrency = { [SLOW!]: 1, [QUICK!]: 1 };

    protected readonly maxAttempts = 3;

    protected readonly minIntervalMs = 50;

    protected readonly maxIntervalMs = 100;

    public quickRan = false;

    public constructor(queue: ProcessQueueService, private readonly slowDone: Promise<void>) {
        super(queue);
    }

    protected async runOne(process: ProcessQueue): Promise<ProcessOutcome> {
        if (process.type === SLOW) await this.slowDone;
        else this.quickRan = true;

        return { id: process.id, result: "succeeded" };
    }
}

describe("the worker loop", () => {
    it("claims work that arrives while a long one runs, without waiting for it to end", async () => {
        const row = (id: number, type: ProcessType): ProcessQueue => ({
            id, type, status: ProcessStatus.PENDING, details: {}, priority: 100, attempts: 0, dedupeKey: null,
            availableAt: new Date(), lockedBy: null, lockedAt: null, lastError: null, createdAt: new Date(), updatedAt: new Date(),
        }) as unknown as ProcessQueue;
        const pending: ProcessQueue[] = [row(1, SLOW!)];
        const queue = {
            claimEach: async (rooms: readonly ClaimRoom[]): Promise<ProcessQueue[]> => {
                const taken = rooms.flatMap((room) => pending.filter((one) => one.type === room.type).slice(0, Math.max(0, room.limit)));

                taken.forEach((one) => pending.splice(pending.indexOf(one), 1));

                return await Promise.resolve(taken);
            },
            saveMany: async (updates: readonly { id: number }[]): Promise<Set<number>> => await Promise.resolve(new Set(updates.map((update) => update.id))),
            countByType: async (): Promise<number> => await Promise.resolve(pending.length),
            extendLease: async (): Promise<number> => await Promise.resolve(0),
            release: async (): Promise<number> => await Promise.resolve(0),
            recoverExpiredLeases: async (): Promise<number> => await Promise.resolve(0),
        } as unknown as ProcessQueueService;
        let endSlow = (): void => undefined;
        const worker = new TwoKindsWorker(queue, new Promise<void>((resolve) => { endSlow = resolve; }));
        const pass = (worker as unknown as { pass(): Promise<number> }).pass();

        await vi.waitFor(() => { expect(pending).toHaveLength(0); }, { timeout: 2000, interval: 10 });
        await new Promise((resolve) => { setTimeout(resolve, 50); });
        pending.push(row(2, QUICK!));

        await vi.waitFor(() => { expect(worker.quickRan).toBe(true); }, { timeout: 2000, interval: 20 });

        endSlow();

        expect(await pass).toBe(2);
    });
});
