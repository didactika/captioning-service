import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ProcessStatus, ProcessType } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { createTestApplication, resetDatabase } from "../support/test-application";

const [KIND] = Object.values(ProcessType) as ProcessType[];

describe("the clock of every row", () => {
    let app: NestFastifyApplication;
    let prisma: PrismaService;

    beforeAll(async () => {
        app = await createTestApplication();
        prisma = app.get(PrismaService);
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(async () => {
        await resetDatabase(app);
    });

    it("stamps created_at and updated_at with the database clock, whatever the clock of the host that writes", async () => {
        vi.useFakeTimers({ now: new Date("2001-01-01T00:00:00.000Z"), toFake: ["Date"] });

        try {
            const row = await prisma.processQueue.create({ data: { type: KIND!, status: ProcessStatus.PENDING, details: {}, dedupeKey: `${KIND!}|${randomUUID()}` } });

            expect(row.createdAt.getUTCFullYear()).toBeGreaterThan(2001);
            expect(row.updatedAt.getUTCFullYear()).toBeGreaterThan(2001);

            const updated = await prisma.processQueue.update({ where: { id: row.id }, data: { attempts: 1 } });

            expect(updated.updatedAt.getUTCFullYear()).toBeGreaterThan(2001);
        } finally {
            vi.useRealTimers();
        }
    });

    it("runs every statement without the JIT compiler", async () => {
        const [setting] = await prisma.$queryRaw<{ jit: string }[]>`SHOW jit`;

        expect(setting?.jit).toBe("off");
    });
});
