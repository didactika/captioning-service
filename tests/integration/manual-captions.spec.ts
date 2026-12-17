import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import RequestUuids from "../../src/modules/captionings/request-uuids";
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, outboxEvents, resetDatabase } from "../support/test-application";
import type { Json } from "../support/types/common.types";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";
const HEARD = [{ start_ms: 1200, end_ms: 4380, text: "Bienvenidos a la primera sesion." }];
const WRITTEN = "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nBienvenidos a la primera sesión.\n\n00:00:04.500 --> 00:00:08.000\nHoy veremos el material.\n";
const WRITTEN_SEGMENTS = [{ start_ms: 1000, end_ms: 4000, text: "Bienvenidos a la primera sesión." }, { start_ms: 4500, end_ms: 8000, text: "Hoy veremos el material." }];
const MANUAL = { kind: "caption", key: "es", label: "Español", language: "es", origin: "manual", sha256: null, media_type: "text/vtt", size_bytes: 120 };

describe("a file with a caption a person wrote in the language of the speech, with the file manager on the bus", () => {
    let app: NestFastifyApplication;
    let handlers: EventProcessConfig[];

    const deliver = async (type: string, payload: Json): Promise<void> => {
        const handler = handlers.find((one) => one.type === type);

        if (!handler) throw new Error(`no handler for ${type}`);

        await handler.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
    };

    const orders = async (name: string): Promise<Json[]> => (await app.get(PrismaService).resilientMqOutboxEvent.findMany({ where: { type: { endsWith: `.${name}` } }, orderBy: { createdAt: "asc" } })).map((row) => ({ type: row.type, payload: row.payloadJson as Json }));

    const tracks = async (): Promise<unknown[]> => (await app.get(PrismaService).track.findMany({ orderBy: { language: "asc" } })).map((track) => [track.language, track.kind, track.status, track.key]);

    const announced = async (attachments?: Json[]): Promise<string> => {
        await deliver("file-manager.file_available", { file: { uuid: FILE, library: { provider: "local", external_id: "media" }, name: "Lesson 01", media_type: "video/mp4" }, renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }], ...(attachments ? { attachments } : {}) });
        await drainQueue(app);

        return (await app.get(PrismaService).captioning.findFirstOrThrow()).uuid;
    };

    const transcribed = async (captioningUuid: string): Promise<void> => {
        const [grant] = await orders("issue_read_grant");

        await deliver("file-manager.read_grant_issued", { request: { uuid: grant!.payload.request.uuid, reference: captioningUuid }, requester: "captioning", file: { uuid: FILE }, grant: { uuid: randomUUID(), rendition: "audio", url: "https://files.example.org/v1/content/grant-token", expires_at: new Date(Date.now() + 3_600_000).toISOString() } });
        await drainQueue(app);

        const [transcribe] = await orders("transcribe_media");

        await deliver("transcription.transcription_completed", { request: { uuid: transcribe!.payload.request.uuid }, transcript: { language: "es", segment_count: 1, sha256: SegmentFingerprint.of(HEARD), part: { index: 0, count: 1 }, segments: HEARD }, metrics: { model: "primary" } });
        await drainQueue(app);
    };

    const read = async (captioningUuid: string, content = WRITTEN): Promise<void> => {
        const [ask] = await orders("read_attachment");

        await deliver("file-manager.attachment_read", { request: { uuid: ask!.payload.request.uuid, reference: captioningUuid }, requester: "captioning", file: { uuid: FILE }, attachment: MANUAL, content });
        await drainQueue(app);
    };

    beforeAll(async () => {
        process.env.FILE_MANAGER_TRANSPORT = "bus";
        process.env.DEFAULT_TARGET_LANGUAGES = "es,en";
        app = await createTestApplication();
        handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
    });

    afterAll(async () => {
        await app.close();
        process.env.FILE_MANAGER_TRANSPORT = "api";
        process.env.DEFAULT_TARGET_LANGUAGES = "en,fr";
    });

    beforeEach(async () => {
        await resetDatabase(app);
    });

    it("transcribes nothing when the request tells the language: it translates from that caption and writes no automatic track in its language", async () => {
        const request = randomUUID();

        await deliver("captioning.caption_file", { request: { uuid: request }, file: { uuid: FILE }, source_language: "es", target_languages: ["es", "en"] });
        await drainQueue(app);

        expect(await orders("read_attachment")).toMatchObject([{ type: "file-manager.read_attachment", payload: { request: { reference: request }, requester: "captioning", file: { uuid: FILE }, attachment: { kind: "caption", language: "es", origin: "manual" } } }]);
        expect(await orders("issue_read_grant")).toHaveLength(0);

        await drainQueue(app);
        expect(await orders("read_attachment")).toHaveLength(1);

        await read(request);

        const [translate] = await orders("translate_content");

        expect(translate!.payload).toMatchObject({ request: { reference: request }, source_language: "es", target_languages: ["en"], content: { type: "segments", items: WRITTEN_SEGMENTS } });
        expect([await orders("issue_read_grant"), await orders("transcribe_media"), await orders("store_attachment")]).toEqual([[], [], []]);
        expect(await tracks()).toEqual([["en", "translated", "PENDING", null], ["es", "original", "KEPT", "es"]]);
        expect(await app.get(PrismaService).captioning.findFirstOrThrow()).toMatchObject({ status: "TRANSLATION_REQUESTED", language: "es", transcriptionUuid: null });
        expect((await outboxEvents(app)).filter((event) => event.name === "caption_published").map((event) => event.payload.track)).toEqual([{ uuid: RequestUuids.language(request, "es"), language: "es", kind: "original", key: "es", status: "kept" }]);
        expect(await app.get(PrismaService).track.findFirstOrThrow({ where: { language: "es" } })).toMatchObject({ content: expect.stringContaining("WEBVTT") });

        const translated = [{ start_ms: 1000, end_ms: 4000, text: "Welcome to the first session." }, { start_ms: 4500, end_ms: 8000, text: "Today we will see the material." }];

        await deliver("translation.translation_completed", { request: { uuid: translate!.payload.request.uuid }, target: { language: "en", routes: [{ model: "example-model" }], item_count: 2, sha256: SegmentFingerprint.of(translated), part: { index: 0, count: 1 }, content: { type: "segments", items: translated } } });
        await drainQueue(app);

        const stores = await orders("store_attachment");

        expect(stores.map((store) => store.payload.attachment.key)).toEqual(["en-auto"]);

        await deliver("file-manager.attachment_stored", { request: { uuid: stores[0]!.payload.request.uuid, reference: `${request}:en` }, requester: "captioning", file: { uuid: FILE }, attachment: { kind: "caption", key: "en-auto", origin: "generated", sha256: null } });

        expect(await tracks()).toEqual([["en", "translated", "STORED", "en-auto"], ["es", "original", "KEPT", "es"]]);
        expect(await app.get(PrismaService).captioning.findFirstOrThrow()).toMatchObject({ status: "COMPLETED", history: [{ status: "waiting" }, { status: "translation_requested", reason: "manual_caption" }, { status: "publishing" }, { status: "completed" }] });
    });

    it("completes at once when that caption is the only language asked for", async () => {
        const request = randomUUID();

        await deliver("captioning.caption_file", { request: { uuid: request }, file: { uuid: FILE }, source_language: "es", target_languages: ["es"] });
        await drainQueue(app);
        await read(request);

        expect(await tracks()).toEqual([["es", "original", "KEPT", "es"]]);
        expect((await app.get(PrismaService).captioning.findFirstOrThrow()).status).toBe("COMPLETED");
        expect(await orders("translate_content")).toHaveLength(0);
    });

    it("asks for that caption once the transcription tells the language, and translates from it instead of from what was heard", async () => {
        const captioningUuid = await announced([{ kind: "caption", key: "es", language: "es", origin: "manual" }]);

        expect(await orders("read_attachment")).toHaveLength(0);

        await transcribed(captioningUuid);

        expect(await orders("read_attachment")).toMatchObject([{ payload: { request: { reference: captioningUuid }, attachment: { kind: "caption", language: "es", origin: "manual" } } }]);
        expect([await orders("translate_content"), await orders("store_attachment")]).toEqual([[], []]);

        await read(captioningUuid);

        expect((await orders("translate_content"))[0]!.payload).toMatchObject({ source_language: "es", target_languages: ["en"], content: { items: WRITTEN_SEGMENTS } });
        expect(await orders("store_attachment")).toHaveLength(0);
        expect(await tracks()).toEqual([["en", "translated", "PENDING", null], ["es", "original", "KEPT", "es"]]);
    });

    it("goes on from the transcription when the file manager says there is none, or the caption has no text", async () => {
        const captioningUuid = await announced();

        await transcribed(captioningUuid);

        const [ask] = await orders("read_attachment");

        await deliver("file-manager.attachment_read_refused", { request: { uuid: ask!.payload.request.uuid, reference: captioningUuid }, requester: "captioning", file: { uuid: FILE }, attachment: { kind: "caption", language: "es", origin: "manual" }, failure: { reason_code: "attachment_not_found", message: "The file has no such attachment.", retryable: false } });
        await drainQueue(app);

        expect((await orders("translate_content"))[0]!.payload).toMatchObject({ content: { items: HEARD } });
        expect((await orders("store_attachment")).map((store) => store.payload.attachment.key)).toEqual(["es-auto"]);
        expect(await tracks()).toEqual([["en", "translated", "PENDING", null], ["es", "original", "STORING", null]]);

        await resetDatabase(app);

        const second = await announced();

        await transcribed(second);
        await read(second, "WEBVTT\n");

        expect((await orders("translate_content"))[0]!.payload).toMatchObject({ content: { items: HEARD } });
    });

    it("does not wait for ever: without an answer in MANUAL_CAPTION_WAIT_SECONDS it goes on from the transcription, and a late answer changes nothing", async () => {
        const captioningUuid = await announced();

        await transcribed(captioningUuid);
        await drainQueue(app);

        expect(await orders("translate_content")).toHaveLength(0);

        await app.get(PrismaService).captioning.update({ where: { uuid: captioningUuid }, data: { manualCaptionAskedAt: new Date(Date.now() - 301_000) } });
        await drainQueue(app);

        expect((await orders("translate_content"))[0]!.payload).toMatchObject({ content: { items: HEARD } });

        await read(captioningUuid);

        expect(await orders("translate_content")).toHaveLength(1);
        expect(await tracks()).toEqual([["en", "translated", "PENDING", null], ["es", "original", "STORING", null]]);
    });

    it("asks nothing when the file was announced without any caption of a person, or the caption is in another language", async () => {
        const captioningUuid = await announced([{ kind: "caption", key: "es-auto", language: "es", origin: "generated" }]);

        await transcribed(captioningUuid);

        expect(await orders("read_attachment")).toHaveLength(0);
        expect((await orders("translate_content"))[0]!.payload).toMatchObject({ content: { items: HEARD } });

        await resetDatabase(app);

        const second = await announced([{ kind: "caption", key: "en", language: "en", origin: "manual" }]);

        await transcribed(second);

        const [ask] = await orders("read_attachment");

        await deliver("file-manager.attachment_read", { request: { uuid: ask!.payload.request.uuid, reference: second }, requester: "another-service", file: { uuid: FILE }, attachment: MANUAL, content: WRITTEN });
        await deliver("file-manager.attachment_read", { request: { uuid: ask!.payload.request.uuid, reference: second }, requester: "captioning", file: { uuid: FILE }, attachment: { ...MANUAL, key: "en", language: "en" }, content: WRITTEN });
        await drainQueue(app);

        expect((await orders("translate_content"))[0]!.payload).toMatchObject({ content: { items: HEARD } });
        expect((await orders("store_attachment")).map((store) => store.payload.attachment.key)).toEqual(["es-auto"]);
    });
});
