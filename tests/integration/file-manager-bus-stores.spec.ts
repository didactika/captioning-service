import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import { ProcessType } from "@prisma/client";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningLedger } from "../../src/modules/captionings/captioning-ledger";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import RequestUuids from "../../src/modules/captionings/request-uuids";
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import { FakeServices } from "../support/fake-services";
import { encryptionKeyFiles } from "../support/message-keys";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, outboxEvents, resetDatabase } from "../support/test-application";
import type { Json } from "../support/types/common.types";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";
const SEGMENTS = [{ start_ms: 1200, end_ms: 4380, text: "Bienvenidos a la primera sesión." }];
const GRANT_URL = "https://files.example.org/v1/content/grant-token-100001";

/**
 * The stores of the tracks and the read grants when the file manager is
 * reached by the bus: refusals that pass, cancellations while a caption is on
 * its way, and grant addresses that never stay in the queue.
 */
describe("stores and grants with the file manager on the bus", () => {
    const services = new FakeServices();
    const own = encryptionKeyFiles("captioning");
    let app: NestFastifyApplication;
    let prisma: PrismaService;
    let handlers: EventProcessConfig[];

    const deliver = async (type: string, payload: Json): Promise<void> => {
        const handler = handlers.find((one) => one.type === type);

        if (!handler) throw new Error(`no handler for ${type}`);

        await handler.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
    };

    const orders = async (name: string): Promise<Json[]> => (await prisma.resilientMqOutboxEvent.findMany({ where: { type: { endsWith: `.${name}` } }, orderBy: { createdAt: "asc" } })).map((row) => ({ type: row.type, payload: row.payloadJson as Json }));

    const grantUuid = "16f551b8-fd40-4468-b1b8-5e6febafb31f";

    const storing = async (): Promise<string> => {
        await deliver("file-manager.file_available", { file: { uuid: FILE, library: { provider: "local", external_id: "media" }, name: "Lesson 01", media_type: "video/mp4" }, renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }], attachments: [] });
        await drainQueue(app);

        const captioning = await prisma.captioning.findFirstOrThrow();
        const [grant] = await orders("issue_read_grant");

        await deliver("file-manager.read_grant_issued", { request: { uuid: grant!.payload.request.uuid, reference: captioning.uuid }, requester: "captioning", file: { uuid: FILE }, grant: { uuid: grantUuid, rendition: "audio", url: GRANT_URL, expires_at: new Date(Date.now() + 3_600_000).toISOString() } });
        await drainQueue(app);

        const [transcribe] = await orders("transcribe_media");

        await deliver("transcription.transcription_completed", { request: { uuid: transcribe!.payload.request.uuid }, transcript: { language: "es", segment_count: 1, sha256: SegmentFingerprint.of(SEGMENTS), part: { index: 0, count: 1 }, segments: SEGMENTS } });
        await drainQueue(app);

        return captioning.uuid;
    };

    const refuse = async (captioningUuid: string, reason: string): Promise<void> => {
        await deliver("file-manager.attachment_refused", { request: { uuid: randomUUID(), reference: `${captioningUuid}:es` }, requester: "captioning", file: { uuid: FILE }, attachment: { kind: "caption", key: "es-auto" }, failure: { reason_code: reason, message: "Refused.", retryable: reason === "retries_exhausted" } });
    };

    const retryNow = async (): Promise<void> => {
        await prisma.processQueue.updateMany({ where: { type: ProcessType.TRACK_PUBLICATION, status: "PENDING" }, data: { availableAt: new Date(Date.now() - 1000) } });
        await drainQueue(app, [ProcessType.TRACK_PUBLICATION]);
    };

    beforeAll(async () => {
        await services.start();
        process.env.FILE_MANAGER_TRANSPORT = "bus";
        process.env.EVENT_ENCRYPTION_KEY_FILE = own.privateKey;
        process.env.DEFAULT_TARGET_LANGUAGES = "";
        app = await createTestApplication();
        prisma = app.get(PrismaService);
        handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
        process.env.FILE_MANAGER_TRANSPORT = "api";
        delete process.env.EVENT_ENCRYPTION_KEY_FILE;
        process.env.DEFAULT_TARGET_LANGUAGES = "en,fr";
    });

    beforeEach(async () => {
        await resetDatabase(app);
        services.reset();
    });

    it("sends again a store the file manager refused as retryable, and fails only the track after five", async () => {
        const captioningUuid = await storing();

        for (let attempt = 1; attempt < 5; attempt++) {
            await refuse(captioningUuid, "retries_exhausted");

            expect(await prisma.track.findFirstOrThrow()).toMatchObject({ status: "STORING", storeAttempts: attempt });
            expect((await prisma.captioning.findFirstOrThrow()).status).toBe("PUBLISHING");

            await retryNow();
        }

        expect(await orders("store_attachment")).toHaveLength(5);

        await refuse(captioningUuid, "retries_exhausted");

        expect(await prisma.track.findFirstOrThrow()).toMatchObject({ status: "FAILED", failure: { reason_code: "publication_retries_exhausted", cause: "track" } });
        expect(await prisma.captioning.findFirstOrThrow()).toMatchObject({ status: "FAILED", failure: { reason_code: "publication_retries_exhausted" } });
    });

    it("fails the captioning when the file is gone, and only the track when the caption is not accepted", async () => {
        const gone = await storing();

        await refuse(gone, "file_not_found");

        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid: gone } })).toMatchObject({ status: "FAILED", failure: { reason_code: "publication_file_not_found" } });

        await resetDatabase(app);

        const invalid = await storing();

        await refuse(invalid, "invalid_attachment");

        expect(await prisma.track.findFirstOrThrow()).toMatchObject({ status: "FAILED", failure: { reason_code: "publication_invalid_attachment", cause: "track" } });
    });

    it("never sends again a store the file manager refused as not retryable, as its contract says of every refusal but retries_exhausted", async () => {
        for (const reason of ["superseded", "exists", "invalid_order"]) {
            await resetDatabase(app);

            const captioningUuid = await storing();

            await refuse(captioningUuid, reason);
            await retryNow();

            expect(await prisma.track.findFirstOrThrow()).toMatchObject({ status: "FAILED", storeAttempts: 1, failure: { reason_code: `publication_${reason}`, cause: "track", retryable: false } });
            expect(await orders("store_attachment")).toHaveLength(1);
        }
    });

    it("records a caption stored after its captioning was canceled, and says so", async () => {
        const captioningUuid = await storing();

        await app.get(CaptioningLedger).cancel(captioningUuid);

        expect(await prisma.track.findFirstOrThrow()).toMatchObject({ status: "CANCELED", failure: { cause: "captioning", reason_code: "captioning_canceled" } });

        await deliver("file-manager.attachment_stored", { request: { uuid: randomUUID(), reference: `${captioningUuid}:es` }, requester: "captioning", file: { uuid: FILE }, attachment: { kind: "caption", key: "es-auto", origin: "generated", sha256: null } });

        const captioning = await prisma.captioning.findUniqueOrThrow({ where: { uuid: captioningUuid }, include: { tracks: true } });
        const published = (await outboxEvents(app)).filter((event) => event.name === "caption_published");

        expect(captioning.status).toBe("CANCELED");
        expect(captioning.tracks[0]).toMatchObject({ status: "STORED", key: "es-auto", failure: null });
        expect(published.map((event) => event.payload)).toEqual([expect.objectContaining({ after_end: true, track: { uuid: RequestUuids.language(captioningUuid, "es"), language: "es", kind: "original", key: "es-auto", status: "stored" } })]);
        expect((captioning.history as Json[]).at(-1)).toMatchObject({ status: "canceled", reason: "track es stored after the captioning ended" });
    });

    it("writes no order for a captioning canceled after its job read it", async () => {
        const captioningUuid = await storing();
        const before = (await orders("store_attachment")).length;

        await app.get(CaptioningLedger).cancel(captioningUuid);

        expect(await app.get(CaptioningLedger).trackStoring(captioningUuid, "es", async () => { throw new Error("no order may be written"); })).toBe(false);
        expect(await app.get(CaptioningLedger).grantAsked(captioningUuid, async () => { throw new Error("no order may be written"); })).toBe(false);
        expect(await orders("store_attachment")).toHaveLength(before);
    });

    it("never keeps the address of a read grant in the queue in clear, and keeps its uuid to revoke it", async () => {
        const captioningUuid = await storing();
        const jobs = await prisma.processQueue.findMany();

        expect(JSON.stringify(jobs)).not.toContain("grant-token");
        expect(jobs.find((job) => job.type === ProcessType.CAPTIONING_START && (job.details as Json).grant)!.details).toMatchObject({ grant: { uuid: grantUuid, rendition: "audio" } });
        expect(((jobs.find((job) => job.type === ProcessType.CAPTIONING_START && (job.details as Json).grant)!.details as Json).grant as Json).url).toBeUndefined();
        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid: captioningUuid } })).grants).toEqual([grantUuid]);
    });

    it("seals the address of a read grant for itself while its job waits", async () => {
        await deliver("file-manager.file_available", { file: { uuid: FILE, library: { provider: "local", external_id: "media" }, name: "Lesson 01", media_type: "video/mp4" }, renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }], attachments: [] });
        await drainQueue(app);

        const captioning = await prisma.captioning.findFirstOrThrow();

        await deliver("file-manager.read_grant_issued", { request: { uuid: randomUUID(), reference: captioning.uuid }, requester: "captioning", file: { uuid: FILE }, grant: { uuid: grantUuid, rendition: "audio", url: GRANT_URL, expires_at: new Date(Date.now() + 3_600_000).toISOString() } });

        const waiting = await prisma.processQueue.findFirstOrThrow({ where: { type: ProcessType.CAPTIONING_START, status: "PENDING" } });

        expect(((waiting.details as Json).grant as Json).url).toMatch(/^sealed:v1:/);
    });

    it("revokes its read grants through the API of the file manager once it ends, while FILE_MANAGER_REVOKES_BY_BUS is off", async () => {
        const captioningUuid = await storing();

        services.grants.set(grantUuid, { revoked: false });
        await deliver("file-manager.attachment_stored", { request: { uuid: randomUUID(), reference: `${captioningUuid}:es` }, requester: "captioning", file: { uuid: FILE }, attachment: { kind: "caption", key: "es-auto", origin: "generated", sha256: null } });

        expect((await prisma.captioning.findFirstOrThrow()).status).toBe("COMPLETED");

        await drainQueue(app, [ProcessType.REMOTE_CANCELLATION]);

        expect(services.grants.get(grantUuid)).toEqual({ revoked: true });
        expect((await outboxEvents(app)).map((event) => event.name)).not.toContain("revoke_read_grant");
    });
});
