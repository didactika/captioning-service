import { ProcessStatus, ProcessType, type ProcessQueue } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { BaseWorker } from "../../src/modules/queue/base.worker";
import type { ProcessQueueService } from "../../src/modules/queue/process-queue.service";
import type { ClaimRoom, ProcessOutcome } from "../../src/types/queue/process-queue.types";

const [BUSY, EMPTY, FED] = Object.values(ProcessType) as ProcessType[];

const row = (id: number, type: ProcessType): ProcessQueue => ({
    id, type, status: ProcessStatus.PENDING, details: {}, priority: 100, attempts: 0, dedupeKey: null,
    availableAt: new Date(), lockedBy: null, lockedAt: null, lastError: null, createdAt: new Date(), updatedAt: new Date(),
}) as unknown as ProcessQueue;

/** A worker whose busy kind runs one at a time and, when asked to, queues one of the fed kind each time. */
class CountingWorker extends BaseWorker {
    protected readonly name = "counting";

    protected readonly concurrency = { [BUSY!]: 1, [EMPTY!]: 1, [FED!]: 1 };

    protected readonly maxAttempts = 3;

    protected readonly minIntervalMs = 500;

    protected readonly maxIntervalMs = 5000;

    public readonly asked = new Map<ProcessType, number>();

    public fedRan = 0;

    public constructor(private readonly pending: ProcessQueue[], private readonly feeding: boolean) {
        super({
            claimEach: async (rooms: readonly ClaimRoom[]): Promise<ProcessQueue[]> => {
                for (const room of rooms) this.asked.set(room.type, (this.asked.get(room.type) ?? 0) + 1);

                const taken = rooms.flatMap((room) => pending.filter((one) => one.type === room.type).slice(0, Math.max(0, room.limit)));

                taken.forEach((one) => pending.splice(pending.indexOf(one), 1));

                return await Promise.resolve(taken);
            },
            saveMany: async (updates: readonly { id: number }[]): Promise<Set<number>> => await Promise.resolve(new Set(updates.map((update) => update.id))),
            countByType: async (): Promise<number> => await Promise.resolve(pending.length),
            extendLease: async (): Promise<number> => await Promise.resolve(0),
            release: async (): Promise<number> => await Promise.resolve(0),
            recoverExpiredLeases: async (): Promise<number> => await Promise.resolve(0),
        } as unknown as ProcessQueueService);
    }

    protected override kindsFedBy(type: ProcessType): readonly ProcessType[] {
        return this.feeding && type === BUSY ? [FED!] : [];
    }

    protected async runOne(process: ProcessQueue): Promise<ProcessOutcome> {
        if (process.type === BUSY && this.feeding) this.pending.push(row(1000 + process.id, FED!));
        if (process.type === FED) this.fedRan++;

        return await Promise.resolve({ id: process.id, result: "succeeded" });
    }
}

describe("the claims of a pass", () => {
    it("does not ask again for a kind the queue had none of, after every process that finishes", async () => {
        const pending = Array.from({ length: 30 }, (_, index) => row(index + 1, BUSY!));
        const worker = new CountingWorker(pending, false);
        const started = Date.now();
        const completed = await (worker as unknown as { pass(): Promise<number> }).pass();

        expect(completed).toBe(30);
        expect(Date.now() - started).toBeLessThan(1000);
        expect(worker.asked.get(BUSY!)).toBeGreaterThanOrEqual(30);
        expect(worker.asked.get(EMPTY!)).toBe(1);
    });

    it("asks at once for the kinds a finished process feeds, without waiting for the next look", async () => {
        const pending = Array.from({ length: 10 }, (_, index) => row(index + 1, BUSY!));
        const worker = new CountingWorker(pending, true);
        const started = Date.now();
        const completed = await (worker as unknown as { pass(): Promise<number> }).pass();

        expect(completed).toBe(20);
        expect(worker.fedRan).toBe(10);
        expect(Date.now() - started).toBeLessThan(1000);
        expect(worker.asked.get(EMPTY!)).toBe(1);
    });
});
