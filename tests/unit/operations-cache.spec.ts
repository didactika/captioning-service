import { ConfigService } from "@nestjs/config";
import { describe, expect, it, vi } from "vitest";
import { OperationsService } from "../../src/modules/operations/operations.service";
import type { PrismaService } from "../../src/database/prisma.service";

describe("the counters of the operations routes", () => {
    it("counts the queue once per OPERATIONS_CACHE_SECONDS, however many times it is asked", async () => {
        const groupBy = vi.fn(async () => [{ type: "CAPTIONING_START", status: "PENDING", _count: { _all: 3 }, _min: { availableAt: new Date() } }]);
        const operations = new OperationsService(new ConfigService({ OPERATIONS_CACHE_SECONDS: 60, EVENT_NAMESPACE: "captioning" }), { processQueue: { groupBy } } as unknown as PrismaService);

        const answers = await Promise.all([operations.queue(), operations.queue(), operations.queue()]);

        await operations.queue();

        expect(groupBy).toHaveBeenCalledOnce();
        expect(groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: { status: { in: ["PENDING", "PROCESSING", "RETRYING", "FAILED"] } } }));
        expect(answers[2]).toEqual(answers[0]);
    });

    it("counts again when the cache is off, and does not keep a count that failed", async () => {
        const groupBy = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue([]);
        const operations = new OperationsService(new ConfigService({ OPERATIONS_CACHE_SECONDS: 60, EVENT_NAMESPACE: "captioning" }), { processQueue: { groupBy } } as unknown as PrismaService);

        await expect(operations.queue()).rejects.toThrow("down");
        await expect(operations.queue()).resolves.toEqual({ types: [] });
        expect(groupBy).toHaveBeenCalledTimes(2);
    });
});
