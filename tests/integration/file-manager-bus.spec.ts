import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import { FakeServices } from "../support/fake-services";
import { encryptionKeyFiles } from "../support/message-keys";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, resetDatabase } from "../support/test-application";
import type { Json } from "../support/types/common.types";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";
const SEGMENTS = [{ start_ms: 1200, end_ms: 4380, text: "Bienvenidos a la primera sesión." }];

describe("captionings with the file manager on the bus", () => {
    const services = new FakeServices();
    const transcription = encryptionKeyFiles("transcription");
    let app: NestFastifyApplication;
    let handlers: EventProcessConfig[];

    const deliver = async (type: string, payload: Json): Promise<void> => {
        const handler = handlers.find((one) => one.type === type);

        if (!handler) throw new Error(`no handler for ${type}`);

        await handler.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
    };

    const orders = async (name: string): Promise<Json[]> => (await app.get(PrismaService).resilientMqOutboxEvent.findMany({ where: { type: { endsWith: `.${name}` } }, orderBy: { createdAt: "asc" } })).map((row) => ({ type: row.type, payload: row.payloadJson as Json }));

    const started = async (): Promise<string> => {
        await deliver("file-manager.file_available", { file: { uuid: FILE, library: { provider: "local", external_id: "media" }, name: "Lesson 01", media_type: "video/mp4" }, renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }], attachments: [] });
        await drainQueue(app);

        return (await app.get(PrismaService).captioning.findFirstOrThrow()).uuid;
    };

    const granted = async (captioningUuid: string): Promise<void> => {
        const [order] = await orders("issue_read_grant");

        await deliver("file-manager.read_grant_issued", { request: { uuid: order!.payload.request.uuid, reference: captioningUuid }, requester: "captioning", file: { uuid: FILE }, grant: { uuid: randomUUID(), rendition: "audio", url: "https://files.example.org/v1/content/grant-token", expires_at: new Date(Date.now() + 3_600_000).toISOString() } });
        await drainQueue(app);
    };

    beforeAll(async () => {
        await services.start();
        process.env.FILE_MANAGER_TRANSPORT = "bus";
        process.env.EVENT_RECIPIENT_KEYS_FILE = transcription.recipients;
        process.env.DEFAULT_TARGET_LANGUAGES = "";
        app = await createTestApplication();
        handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
        process.env.FILE_MANAGER_TRANSPORT = "api";
        delete process.env.EVENT_RECIPIENT_KEYS_FILE;
        process.env.DEFAULT_TARGET_LANGUAGES = "en,fr";
    });

    beforeEach(async () => {
        await resetDatabase(app);
        services.reset();
    });

    it("asks the file manager for the grant by an order, and sends the transcription with the address sealed for it", async () => {
        const captioningUuid = await started();
        const [grant] = await orders("issue_read_grant");

        expect(grant).toMatchObject({ type: "file-manager.issue_read_grant", payload: { request: { reference: captioningUuid }, requester: "captioning", file: { uuid: FILE }, rendition: "audio", expires_in_seconds: 3_600 } });
        expect(await orders("transcribe_media")).toHaveLength(0);

        await granted(captioningUuid);

        const [transcribe] = await orders("transcribe_media");

        expect(transcribe!.payload.media.url).toMatch(/^sealed:v1:/);
        expect(JSON.stringify(transcribe)).not.toContain("grant-token");
        expect((await app.get(PrismaService).captioning.findFirstOrThrow()).status).toBe("TRANSCRIPTION_REQUESTED");
        expect(services.calls).toHaveLength(0);
    });

    it("stores the caption by an order and ends the track with the answer, keeping one put there by a person", async () => {
        const captioningUuid = await started();

        await granted(captioningUuid);

        const [transcribe] = await orders("transcribe_media");

        await deliver("transcription.transcription_completed", { request: { uuid: transcribe!.payload.request.uuid }, transcript: { language: "es", segment_count: 1, sha256: SegmentFingerprint.of(SEGMENTS), part: { index: 0, count: 1 }, segments: SEGMENTS }, metrics: { model: "primary" } });
        await drainQueue(app);

        const [store] = await orders("store_attachment");

        expect(store).toMatchObject({ type: "file-manager.store_attachment", payload: { request: { reference: `${captioningUuid}:es` }, requester: "captioning", file: { uuid: FILE }, attachment: { kind: "caption", key: "es-auto", origin: "generated", media_type: "text/vtt" }, replace: "generated_only" } });

        await deliver("file-manager.attachment_stored", { request: { uuid: randomUUID(), reference: `${captioningUuid}:es` }, requester: "another-service", file: { uuid: FILE }, attachment: { kind: "caption", key: "es-auto", origin: "generated", sha256: null } });
        expect((await app.get(PrismaService).track.findFirstOrThrow()).status).toBe("STORING");
        expect(await app.get(PrismaService).captioning.findFirstOrThrow()).toMatchObject({ status: "PUBLISHING", waitingOn: "file_manager.store" });

        await deliver("file-manager.attachment_refused", { request: { uuid: store!.payload.request.uuid, reference: `${captioningUuid}:es` }, requester: "captioning", file: { uuid: FILE }, attachment: { kind: "caption", key: "es-auto" }, failure: { reason_code: "manual_exists", message: "A caption put there by a person is kept.", retryable: false } });

        expect(await app.get(PrismaService).track.findFirstOrThrow()).toMatchObject({ status: "KEPT", content: null });
        expect((await app.get(PrismaService).captioning.findFirstOrThrow()).status).toBe("COMPLETED");
        expect(services.calls).toHaveLength(0);
    });

    it("fails the captioning when the file manager refuses the grant for good, and asks again later when the content has not arrived", async () => {
        const captioningUuid = await started();

        await deliver("file-manager.read_grant_refused", { request: { uuid: randomUUID(), reference: captioningUuid }, requester: "captioning", file: { uuid: FILE }, failure: { reason_code: "file_not_available", message: "The content of the file has not arrived yet.", retryable: true } });

        expect(await app.get(PrismaService).captioning.findFirstOrThrow()).toMatchObject({ status: "WAITING", grantRenewals: 1 });

        await deliver("file-manager.read_grant_refused", { request: { uuid: randomUUID(), reference: captioningUuid }, requester: "captioning", file: { uuid: FILE }, failure: { reason_code: "no_audio", message: "No rendition of the file has audio.", retryable: false } });

        expect(await app.get(PrismaService).captioning.findFirstOrThrow()).toMatchObject({ status: "FAILED", failure: { stage: "file_manager", reason_code: "file_manager_no_audio", retryable: false } });
    });
});
