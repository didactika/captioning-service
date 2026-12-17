import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ProcessStatus, ProcessType } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { ProcessQueueService } from "../../src/modules/queue/process-queue.service";
import { ServiceWorker } from "../../src/modules/worker/service.worker";
import { drainQueue } from "../support/queue-drain";
import RequestUuids from "../../src/modules/captionings/request-uuids";
import { createTestApplication, outboxEvents, resetDatabase } from "../support/test-application";

const CAPTIONING = "84655405-73b4-40cc-8774-c8105ffd94ce";
const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

describe("the background work", () => {
    let app: NestFastifyApplication;

    beforeAll(async () => {
        app = await createTestApplication();
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(async () => {
        await resetDatabase(app);
    });

    it("removes what passed its retention", async () => {
        const prisma = app.get(PrismaService);
        const old = new Date(Date.now() - 400 * 86_400_000);
        const kept = "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091";

        await prisma.$transaction([
            prisma.$executeRaw`SET LOCAL session_replication_role = replica`,
            prisma.processQueue.create({ data: { type: ProcessType.CAPTIONING_START, status: ProcessStatus.COMPLETED, details: { captioningUuid: kept }, updatedAt: old } }),
            prisma.serviceCall.create({ data: { service: "file-manager", operation: "grant", status: "completed", createdAt: old } }),
            prisma.captioning.create({ data: { uuid: CAPTIONING, source: "api", owner: "writer", fileUuid: FILE, targets: [], status: "COMPLETED", history: [], finishedAt: old } }),
            prisma.captioning.create({ data: { uuid: kept, source: "api", owner: "writer", fileUuid: FILE, targets: [], status: "COMPLETED", history: [], finishedAt: new Date() } }),
            prisma.deletedRecord.create({ data: { modelName: "mirror_file_manager.file", campusUuid: "file-manager", externalId: FILE, deletedAt: old, eventUuid: CAPTIONING, expiresAt: new Date(old.getTime() + 86_400_000) } }),
            prisma.deletedRecord.create({ data: { modelName: "mirror_file_manager.file", campusUuid: "file-manager", externalId: kept, deletedAt: new Date(), eventUuid: kept, expiresAt: new Date(Date.now() + 86_400_000) } }),
            prisma.processQueue.createMany({ data: ["finished_job", "service_call", "captioning", "deleted_record"].map((target) => ({ type: ProcessType.RETENTION_CLEANUP, status: ProcessStatus.PENDING, details: { target } })) }),
        ]);

        await drainQueue(app, [ProcessType.RETENTION_CLEANUP]);

        expect(await prisma.serviceCall.count()).toBe(0);
        expect(await prisma.processQueue.count({ where: { type: ProcessType.CAPTIONING_START } })).toBe(0);
        expect(await prisma.captioning.findMany({ select: { uuid: true } })).toEqual([{ uuid: kept }]);
        expect(await prisma.deletedRecord.findMany({ select: { externalId: true } })).toEqual([{ externalId: kept }]);
    });

    it("publishes each track in its own job, once while it is unfinished", async () => {
        const service = app.get(ProcessQueueService);

        await service.enqueue(ProcessType.TRACK_PUBLICATION, { captioningUuid: CAPTIONING, language: "en" });
        await service.enqueue(ProcessType.TRACK_PUBLICATION, { captioningUuid: CAPTIONING, language: "en" });
        await service.enqueue(ProcessType.TRACK_PUBLICATION, { captioningUuid: CAPTIONING, language: "fr" });

        expect(await app.get(PrismaService).processQueue.count({ where: { type: ProcessType.TRACK_PUBLICATION } })).toBe(2);
    });

    it("fails one track when its publication runs out of attempts, and closes the captioning", async () => {
        const prisma = app.get(PrismaService);

        await prisma.captioning.create({ data: { uuid: CAPTIONING, reference: "example-100001", source: "api", owner: "writer", fileUuid: FILE, targets: ["en"], status: "TRANSLATING", history: [], tracks: { createMany: { data: [{ language: "es", uuid: RequestUuids.language(CAPTIONING, "es"), kind: "original", status: "STORED", key: "es-auto" }, { language: "en", uuid: RequestUuids.language(CAPTIONING, "en"), kind: "translated", status: "READY", content: "WEBVTT\n" }] } } } });

        const job = await prisma.processQueue.create({ data: { type: ProcessType.TRACK_PUBLICATION, status: ProcessStatus.PROCESSING, lockedBy: (app.get(ServiceWorker) as unknown as { workerId: string }).workerId, details: { captioningUuid: CAPTIONING, language: "en", failureCode: "file_manager_unavailable" } } });

        await (app.get(ServiceWorker) as unknown as { saveResult(process: unknown, update: unknown): Promise<void> }).saveResult(job, { id: job.id, status: ProcessStatus.FAILED, attempts: 6, details: job.details });

        const events = await outboxEvents(app);

        expect(events.map((event) => event.name)).toEqual(["caption_failed", "captioning_completed", "notification_generated"]);
        expect(events[0]!.payload).toMatchObject({ captioning: { uuid: CAPTIONING }, track: { uuid: RequestUuids.language(CAPTIONING, "en"), language: "en", status: "failed" }, failure: { reason_code: "file_manager_unavailable", cause: "track" } });
        expect(events[1]!.payload).toMatchObject({ captioning: { uuid: CAPTIONING, reference: "example-100001" }, status: "completed", languages: [{ language: "es", status: "stored" }, { language: "en", status: "failed", reason_code: "file_manager_unavailable" }] });
        expect(events[2]!.payload).toMatchObject({ notification: { kind: "captioning_job_failed", details: { job_type: "TRACK_PUBLICATION", captioning_uuid: CAPTIONING, language: "en" } } });
    });

    it("fails the whole captioning when its start runs out of attempts", async () => {
        const prisma = app.get(PrismaService);

        await prisma.captioning.create({ data: { uuid: CAPTIONING, source: "api", owner: "writer", fileUuid: FILE, targets: [], status: "WAITING", history: [] } });

        const job = await prisma.processQueue.create({ data: { type: ProcessType.CAPTIONING_START, status: ProcessStatus.PROCESSING, lockedBy: (app.get(ServiceWorker) as unknown as { workerId: string }).workerId, details: { captioningUuid: CAPTIONING } } });

        await (app.get(ServiceWorker) as unknown as { saveResult(process: unknown, update: unknown): Promise<void> }).saveResult(job, { id: job.id, status: ProcessStatus.FAILED, attempts: 6, details: job.details });

        expect((await outboxEvents(app)).map((event) => event.name)).toEqual(["captioning_failed", "notification_generated"]);
    });

    it("gives up on a job that keeps asking to be tried again once it reaches the attempt ceiling", () => {
        const worker = app.get(ServiceWorker) as unknown as { maxAttempts: number; buildProcessUpdate(process: unknown, outcome: unknown): { status: ProcessStatus; attempts: number } };
        const job = (attempts: number) => ({ id: 1, type: ProcessType.RETENTION_CLEANUP, status: ProcessStatus.PROCESSING, attempts, details: {} });
        const retry = { id: 1, result: "retry", error: new Error("The service it calls failed") };

        expect(worker.buildProcessUpdate(job(0), retry)).toMatchObject({ status: ProcessStatus.RETRYING, attempts: 1 });
        expect(worker.buildProcessUpdate(job(worker.maxAttempts - 1), retry)).toMatchObject({ status: ProcessStatus.FAILED, attempts: worker.maxAttempts });
    });
});
