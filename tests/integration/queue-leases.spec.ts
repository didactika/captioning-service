import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ProcessStatus, ProcessType, type ProcessQueue } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { LeaseLostError } from "../../src/modules/queue/lease-lost.error";
import { ProcessQueueService } from "../../src/modules/queue/process-queue.service";
import { createTestApplication, resetDatabase } from "../support/test-application";

const [KIND] = Object.values(ProcessType) as ProcessType[];

describe("the process queue", () => {
    let app: NestFastifyApplication;
    let prisma: PrismaService;
    let queue: ProcessQueueService;

    const queued = async (): Promise<ProcessQueue> => await prisma.processQueue.create({
        data: { type: KIND!, status: ProcessStatus.PENDING, details: {}, dedupeKey: `${KIND!}|${randomUUID()}`, availableAt: new Date(Date.now() - 60_000) },
    });

    beforeAll(async () => {
        app = await createTestApplication();
        prisma = app.get(PrismaService);
        queue = app.get(ProcessQueueService);
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(async () => {
        await resetDatabase(app);
    });

    it("writes a result only while the writer still holds the lease", async () => {
        const row = await queued();
        const [claimed] = await queue.claim([KIND!], 1, "worker-a");

        expect(claimed?.id).toBe(row.id);

        await prisma.processQueue.update({ where: { id: row.id }, data: { lockedBy: "worker-b" } });

        await expect(queue.saveResults([{ id: row.id, status: ProcessStatus.COMPLETED, attempts: 1 }], "worker-a")).rejects.toBeInstanceOf(LeaseLostError);
        expect(await prisma.processQueue.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: ProcessStatus.PROCESSING, lockedBy: "worker-b" });

        await queue.saveResults([{ id: row.id, status: ProcessStatus.COMPLETED, attempts: 1 }], "worker-b");

        expect(await prisma.processQueue.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: ProcessStatus.COMPLETED, lockedBy: null, dedupeKey: null });
    });

    it("counts the lost run as an attempt when it recovers an expired lease, by the database clock", async () => {
        const row = await queued();

        await queue.claim([KIND!], 1, "worker-a");
        await prisma.$executeRaw`UPDATE "operations"."process_queue" SET "locked_at" = NOW() - INTERVAL '10 minutes' WHERE "id" = ${row.id}`;

        expect(await queue.recoverExpiredLeases([KIND!], 5 * 60 * 1000)).toBe(1);
        expect(await prisma.processQueue.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: ProcessStatus.PENDING, attempts: 1, lockedBy: null });
        expect((await prisma.processQueue.findUniqueOrThrow({ where: { id: row.id } })).lastError).toMatch(/^LeaseExpired/);

        await queue.claim([KIND!], 1, "worker-a");

        expect(await queue.extendLease([row.id], "worker-a")).toBe(1);
        expect(await queue.recoverExpiredLeases([KIND!], 5 * 60 * 1000)).toBe(0);
    });

    it("releases the dedupe key of skipped work, so the same work can be queued again", async () => {
        const row = await queued();

        await queue.claim([KIND!], 1, "worker-a");
        await queue.saveResults([{ id: row.id, status: ProcessStatus.SKIPPED, attempts: 0 }], "worker-a");

        expect(await prisma.processQueue.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: ProcessStatus.SKIPPED, dedupeKey: null });
    });

    it("sets the next run by the database clock", async () => {
        const row = await queued();

        await queue.claim([KIND!], 1, "worker-a");
        await queue.saveResults([{ id: row.id, status: ProcessStatus.RETRYING, attempts: 1, delayMs: 60_000 }], "worker-a");

        const [measured] = await prisma.$queryRaw<{ ahead: number }[]>`SELECT EXTRACT(EPOCH FROM ("available_at" - NOW()))::float AS "ahead" FROM "operations"."process_queue" WHERE "id" = ${row.id}`;

        expect(measured?.ahead).toBeGreaterThan(55);
        expect(measured?.ahead).toBeLessThanOrEqual(60);
    });
});

describe("queueing with a delay", () => {
    let app: NestFastifyApplication;
    let prisma: PrismaService;

    beforeAll(async () => {
        app = await createTestApplication();
        prisma = app.get(PrismaService);
    });

    afterAll(async () => {
        await app.close();
    });

    it("makes the process due after the delay, by the database clock", async () => {
        await resetDatabase(app);

        const queue = app.get(ProcessQueueService) as unknown as { insertUnlessQueued(type: ProcessType, details: object[], options: { delayMs: number }): Promise<ProcessQueue[]> };
        const [row] = await queue.insertUnlessQueued(KIND!, [{}], { delayMs: 120_000 });
        const [measured] = await prisma.$queryRaw<{ ahead: number }[]>`SELECT EXTRACT(EPOCH FROM ("available_at" - NOW()))::float AS "ahead" FROM "operations"."process_queue" WHERE "id" = ${row!.id}`;

        expect(measured?.ahead).toBeGreaterThan(115);
        expect(measured?.ahead).toBeLessThanOrEqual(120);
    });
});
