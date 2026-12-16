import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ProcessType } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningLedger } from "../../src/modules/captionings/captioning-ledger";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import RequestUuids from "../../src/modules/captionings/request-uuids";
import { RemoteCancellationRunner } from "../../src/modules/work/remote-cancellation.runner";
import { ServiceWorker } from "../../src/modules/worker/service.worker";
import type { ProcessUpdate } from "../../src/types/queue/process-queue.types";
import { FakeServices } from "../support/fake-services";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, outboxEvents, resetDatabase } from "../support/test-application";
import type { Json } from "../support/types/common.types";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

/**
 * The requests sent to transcription and translation through their API: one
 * `request.uuid` however often a job runs, a cancellation that catches a call
 * on its way, the answers that mean wait, the running status, the
 * fingerprint of the results, and the cancellation that cannot be delivered.
 */
describe("requests through the API of the other services", () => {
    const services = new FakeServices();
    let app: NestFastifyApplication;
    let prisma: PrismaService;

    const order = async (uuid = randomUUID()): Promise<string> => {
        await app.get(CaptioningsService).submitOrder({ uuid: randomUUID(), fired_at: new Date().toISOString(), request: { uuid, priority: "normal" }, file: { uuid: FILE } });

        return uuid;
    };

    beforeAll(async () => {
        process.env.SERVICES_TRANSPORT = "api";
        process.env.DEFAULT_TARGET_LANGUAGES = "en";
        await services.start();
        app = await createTestApplication();
        prisma = app.get(PrismaService);
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
        delete process.env.SERVICES_TRANSPORT;
        process.env.DEFAULT_TARGET_LANGUAGES = "en,fr";
    });

    beforeEach(async () => {
        await resetDatabase(app);
        services.reset();
        services.files.set(FILE, { uuid: FILE, media_type: "video/mp4", renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 9000 }] });
        services.transcript = { language: "es", segments: [{ start_ms: 0, end_ms: 1500, text: "Hola a todos." }] };
    });

    it("sends the same request.uuid however many times the job runs, derived from the captioning, and writes it before the call", async () => {
        const uuid = await order();

        services.failing = { "tr POST": 500 };
        await drainQueue(app, [ProcessType.CAPTIONING_START]);

        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).transcriptionUuid).toBe(RequestUuids.of(uuid, "transcription", 0));

        services.failing = {};
        await prisma.processQueue.updateMany({ data: { status: "PENDING", availableAt: new Date(Date.now() - 1000) } });
        await drainQueue(app, [ProcessType.CAPTIONING_START]);

        const sent = services.calls.filter((call) => call.method === "POST" && call.path === "/v1/transcriptions").map((call) => (call.body!.request as Json).uuid);

        expect(sent).toEqual([RequestUuids.of(uuid, "transcription", 0), RequestUuids.of(uuid, "transcription", 0)]);
        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).status).toBe("TRANSCRIPTION_REQUESTED");
    });

    it("cancels the transcription a call was asking for when the captioning was canceled while the call was on its way", async () => {
        const uuid = await order();

        services.beforeAnswer = async (call) => {
            if (call.method === "POST" && call.path === "/v1/transcriptions") await app.get(CaptioningLedger).cancel(uuid);
        };
        await drainQueue(app, [ProcessType.CAPTIONING_START]);
        services.beforeAnswer = null;
        await drainQueue(app, [ProcessType.REMOTE_CANCELLATION]);

        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).status).toBe("CANCELED");
        expect(services.calls.filter((call) => call.method === "DELETE" && call.service === "tr").map((call) => call.path)).toContain(`/v1/transcriptions/${RequestUuids.of(uuid, "transcription", 0)}`);
    });

    it("waits without failing when a service does not accept its key, and tells the operators once", async () => {
        const uuid = await order();

        services.failing = { tr: 401 };

        const first = await drainQueue(app, [ProcessType.CAPTIONING_START]);

        await prisma.processQueue.updateMany({ data: { availableAt: new Date(Date.now() - 1000) } });

        const second = await drainQueue(app, [ProcessType.CAPTIONING_START]);
        const alerts = (await outboxEvents(app)).filter((event) => event.name === "notification_generated").map((event) => (event.payload as Json).notification);

        expect([first[0], second[0]]).toMatchObject([{ result: "notYet", retryAfterMs: 60_000 }, { result: "notYet" }]);
        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).status).toBe("WAITING");
        expect(alerts).toEqual([expect.objectContaining({ kind: "service_access_denied", details: expect.objectContaining({ service: "transcription", status: 401 }) })]);

        services.failing = { tr: 408 };
        await prisma.processQueue.updateMany({ data: { availableAt: new Date(Date.now() - 1000) } });

        expect(await drainQueue(app, [ProcessType.CAPTIONING_START])).toMatchObject([{ result: "notYet", retryAfterMs: 5_000 }]);
    });

    it("moves to transcribing when the transcription service reports it running, and polls less often as it ages", async () => {
        const uuid = await order();

        await drainQueue(app, [ProcessType.CAPTIONING_START]);
        services.transcriptionStatus = "transcribing";

        const [poll] = await drainQueue(app, [ProcessType.TRANSCRIPTION_POLL]);

        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).status).toBe("TRANSCRIBING");
        expect(poll).toMatchObject({ result: "notYet" });
        expect(poll!.retryAfterMs).toBeGreaterThanOrEqual(100);
        expect(poll!.retryAfterMs).toBeLessThan(200);
    });

    it("checks the fingerprint the transcription service gave, not one it computes itself", async () => {
        const uuid = await order();

        services.wrongSha256 = true;

        for (let round = 0; round < 3; round++) await drainQueue(app);

        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "FAILED", failure: { reason_code: "transcription_result_mismatch" } });
    });

    it("waits longer and longer when the other services cannot be told of a cancellation, and then gives up", async () => {
        const runner = app.get(RemoteCancellationRunner);
        const waits: (number | undefined)[] = [];
        let details: Json = { captioningUuid: randomUUID(), transcriptionUuid: randomUUID() };

        services.failing = { tr: 500 };

        for (let round = 0; round < 7; round++) {
            const outcome = await runner.run({ id: 1, type: ProcessType.REMOTE_CANCELLATION, details } as never);

            waits.push(outcome.result === "notYet" ? outcome.retryAfterMs : -1);
            details = outcome.newDetails as Json;
        }

        expect(waits).toEqual([60_000, 600_000, 3_600_000, 10_800_000, 21_600_000, 43_200_000, -1]);
    });

    it("raises remote_cancel_undelivered when the other services could never be told, and leaves the ended captioning as it was", async () => {
        const uuid = await order();

        await app.get(CaptioningLedger).cancel(uuid);

        const worker = app.get(ServiceWorker) as unknown as { workerId: string; saveResult: (process: unknown, update: ProcessUpdate) => Promise<void> };
        const job = await prisma.processQueue.create({ data: { type: ProcessType.REMOTE_CANCELLATION, status: "PROCESSING", lockedBy: worker.workerId, lockedAt: new Date(), attempts: 9, details: { captioningUuid: uuid, transcriptionUuid: randomUUID(), rounds: 7 } } });

        await worker.saveResult(job, { id: job.id, status: "FAILED", attempts: 10, lastError: "ServiceError: down" });

        const alerts = (await outboxEvents(app)).filter((event) => event.name === "notification_generated").map((event) => (event.payload as Json).notification as Json);

        expect(alerts).toEqual([expect.objectContaining({ kind: "remote_cancel_undelivered", severity: "warning", details: expect.objectContaining({ captioning_uuid: uuid, rounds: 7 }) })]);
        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "CANCELED", failure: null });
    });
});
