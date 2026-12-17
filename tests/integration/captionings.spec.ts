import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import { ProcessType } from "@prisma/client";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import RequestUuids from "../../src/modules/captionings/request-uuids";
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import { FakeServices } from "../support/fake-services";
import type { FakeSegment } from "../support/types/fake-services.types";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, outboxEvents, resetDatabase, writeKeys } from "../support/test-application";
import type { TestKey } from "../support/types/test-application.types";
import type { Json } from "../support/types/common.types";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

const SEGMENTS: FakeSegment[] = [
    { start_ms: 1200, end_ms: 4380, text: "Bienvenidos a la primera sesión." },
    { start_ms: 4600, end_ms: 8120, text: "Let us start with the reading list.", language: "en" },
];

describe("captionings, with orders and events on the bus", () => {
    const services = new FakeServices();
    let app: NestFastifyApplication;
    let handlers: EventProcessConfig[];
    let keys: Record<string, TestKey>;

    const deliver = async (type: string, payload: Json): Promise<void> => {
        const handler = handlers.find((one) => one.type === type);

        if (!handler) throw new Error(`no handler for ${type}`);

        await handler.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
    };

    const fileAvailable = async (file = FILE, mediaType = "video/mp4", renditions: Json[] = [{ key: "original", kind: "original", has_audio: true, has_video: true, size_bytes: 9000 }, { key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }]) => {
        await deliver("file-manager.file_available", { file: { uuid: file, library: { provider: "local", external_id: "media" }, name: "Lesson 01", media_type: mediaType }, renditions, attachments: [] });
    };

    const orders = async (name: string): Promise<Json[]> => (await app.get(PrismaService).resilientMqOutboxEvent.findMany({ where: { type: { endsWith: `.${name}` } }, orderBy: { createdAt: "asc" } })).map((row) => ({ type: row.type, payload: row.payloadJson as Json }));

    const transcribed = async (segments: FakeSegment[] = SEGMENTS, language: string | null = "es"): Promise<string> => {
        const [order] = await orders("transcribe_media");
        const requestUuid = order!.payload.request.uuid as string;

        await deliver("transcription.transcription_completed", { request: { uuid: requestUuid }, transcript: { language, segment_count: segments.length, sha256: SegmentFingerprint.of(segments), part: { index: 0, count: 1 }, segments }, metrics: { model: "primary" } });

        return requestUuid;
    };

    const translated = (language: string): FakeSegment[] => SEGMENTS.map((segment) => ({ start_ms: segment.start_ms, end_ms: segment.end_ms, text: `${language}: ${segment.text}` }));

    const translationDone = async (requestUuid: string, language: string, parts = 1): Promise<void> => {
        const items = translated(language);
        const size = Math.ceil(items.length / parts);

        for (let index = 0; index < parts; index++) {
            await deliver("translation.translation_completed", { request: { uuid: requestUuid }, target: { language, routes: [{ source: "es", model: "example-model-" + language, score: 0.9 }], copied: 0, untranslated: 0, item_count: items.length, sha256: SegmentFingerprint.of(items), bytes: 1, part: { index, count: parts }, content: { type: "segments", items: items.slice(index * size, (index + 1) * size) } } });
        }
    };

    beforeAll(async () => {
        await services.start();
        keys = await writeKeys([{ id: "writer", scopes: ["captionings:read", "captionings:write"] }, { id: "auditor", scopes: ["captionings:read", "captionings:read_all", "operations:read"] }]);
        app = await createTestApplication();
        handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
    });

    beforeEach(async () => {
        await resetDatabase(app);
        services.reset();
        services.files.set(FILE, { uuid: FILE, media_type: "video/mp4", renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }] });
    });

    it("captions a new medium: transcribes it, translates it into the default languages and stores every track", async () => {
        await fileAvailable();

        const captioning = await app.get(PrismaService).captioning.findFirstOrThrow();

        expect(captioning).toMatchObject({ status: "WAITING", source: "event", rendition: null, targets: ["en", "fr"] });

        await drainQueue(app);

        const [transcribe] = await orders("transcribe_media");

        expect(transcribe).toMatchObject({ type: "transcription.transcribe_media", payload: { request: { reference: captioning.uuid, priority: "normal" }, media: { url: `https://files.example.org/v1/content/${FILE}-audio` }, options: { languages: [] } } });

        await deliver("transcription.language_detected", { request: { uuid: transcribe!.payload.request.uuid }, language: "es", languages: [] });
        await transcribed();
        await drainQueue(app);

        const [translate] = await orders("translate_content");

        expect(translate).toMatchObject({ type: "translation.translate_content", payload: { source_language: "es", target_languages: ["en", "fr"], content: { type: "segments", items: SEGMENTS } } });
        expect(services.attachments.get(FakeServices.attachmentKey(FILE, "es-auto"))).toMatchObject({ origin: "generated", label: "Español (auto)" });
        expect(services.attachments.get(FakeServices.attachmentKey(FILE, "es-auto"))!.content).toBe("WEBVTT\n\n00:00:01.200 --> 00:00:04.380\nBienvenidos a la primera sesión.\n\n00:00:04.600 --> 00:00:08.120\n<lang en>Let us start with the reading list.</lang>\n");

        const translationUuid = translate!.payload.request.uuid as string;

        await translationDone(translationUuid, "en", 2);
        await translationDone(translationUuid, "fr");
        await deliver("translation.translation_request_completed", { request: { uuid: translationUuid }, status: "completed", targets: [{ language: "en", status: "done" }, { language: "fr", status: "done" }] });
        await drainQueue(app);

        const read = await app.inject({ method: "GET", url: `/v1/captionings/${captioning.uuid}`, headers: keys.auditor!.header });
        const view = JSON.parse(read.body) as Json;

        expect(view).toMatchObject({ status: "completed", language: "es", source_language: null, file: { uuid: FILE, library: { provider: "local", external_id: "media" } }, transcription: { uuid: transcribe!.payload.request.uuid }, translation: { uuid: translationUuid } });
        expect(view.languages.map((track: Json) => [track.language, track.kind, track.status, track.key])).toEqual([["es", "original", "stored", "es-auto"], ["en", "translated", "stored", "en-auto"], ["fr", "translated", "stored", "fr-auto"]]);
        expect(view.history.map((step: Json) => step.status)).toEqual(["waiting", "transcription_requested", "transcribed", "translation_requested", "publishing", "completed"]);
        expect(services.attachments.get(FakeServices.attachmentKey(FILE, "fr-auto"))).toMatchObject({ label: "Français (auto)" });
        expect((await outboxEvents(app)).map((event) => event.name).filter((name) => name.startsWith("caption"))).toEqual(["captioning_started", "caption_published", "caption_published", "caption_published", "captioning_completed"]);
        expect(await app.get(PrismaService).track.count({ where: { content: { not: null } } })).toBe(0);
        expect(await app.get(PrismaService).resultPart.count()).toBe(0);
    });

    it("never replaces a caption put there by a person, and replaces one it generated", async () => {
        services.attachments.set(FakeServices.attachmentKey(FILE, "es-auto"), { origin: "manual", content: "WEBVTT\n", label: "Español", etag: "\"manual\"" });
        services.attachments.set(FakeServices.attachmentKey(FILE, "en-auto"), { origin: "generated", content: "WEBVTT\n", label: "English (auto)", etag: "\"old\"" });
        await fileAvailable();
        await drainQueue(app);
        await transcribed();
        await drainQueue(app);

        const [translate] = await orders("translate_content");

        await translationDone(translate!.payload.request.uuid as string, "en");
        await translationDone(translate!.payload.request.uuid as string, "fr");
        await drainQueue(app);

        const tracks = await app.get(PrismaService).track.findMany({ orderBy: { language: "asc" } });

        expect(tracks.map((track) => [track.language, track.status])).toEqual([["en", "STORED"], ["es", "KEPT"], ["fr", "STORED"]]);
        expect(services.attachments.get(FakeServices.attachmentKey(FILE, "es-auto"))!.content).toBe("WEBVTT\n");
        expect(services.attachments.get(FakeServices.attachmentKey(FILE, "en-auto"))!.content).toContain("en: Bienvenidos");
        expect(services.calls.filter((call) => call.method === "PUT").map((call) => [call.path.split("/").pop(), call.headers["if-match"] ?? call.headers["if-none-match"]])).toEqual(expect.arrayContaining([["en-auto", "\"old\""], ["fr-auto", "*"]]));
        expect((await app.get(PrismaService).captioning.findFirstOrThrow()).status).toBe("COMPLETED");
    });

    it("reaches the same end whatever the order of the events of the translation", async () => {
        await fileAvailable();
        await drainQueue(app);
        await transcribed();
        await drainQueue(app);

        const [translate] = await orders("translate_content");
        const translationUuid = translate!.payload.request.uuid as string;

        await deliver("translation.translation_request_completed", { request: { uuid: translationUuid }, status: "completed", targets: [{ language: "en", status: "done" }, { language: "fr", status: "failed", reason_code: "pair_unsupported" }] });
        await drainQueue(app);

        expect((await app.get(PrismaService).captioning.findFirstOrThrow()).status).toBe("TRANSLATION_REQUESTED");

        await translationDone(translationUuid, "en");
        await translationDone(translationUuid, "en");
        await drainQueue(app);

        const captioning = await app.get(PrismaService).captioning.findFirstOrThrow({ include: { tracks: { orderBy: { language: "asc" } } } });
        const completed = (await outboxEvents(app)).find((event) => event.name === "captioning_completed")!.payload as Json;

        expect(captioning.status).toBe("COMPLETED");
        expect(completed).toMatchObject({ status: "completed" });
        expect((captioning.history as Json[]).at(-1)).toMatchObject({ status: "completed", reason: "1 of 3 languages failed" });
        expect(captioning.tracks.map((track) => [track.language, track.status])).toEqual([["en", "STORED"], ["es", "STORED"], ["fr", "FAILED"]]);
        expect(captioning.tracks.find((track) => track.language === "fr")!.failure).toMatchObject({ stage: "translation", reason_code: "translation_pair_unsupported", cause: "track", retryable: false });
        expect(completed.languages).toEqual(expect.arrayContaining([{ uuid: RequestUuids.language(captioning.uuid, "fr"), language: "fr", kind: "translated", status: "failed", reason_code: "translation_pair_unsupported" }]));
        expect((await outboxEvents(app)).filter((event) => event.name === "caption_failed").map((event) => event.payload)).toEqual([expect.objectContaining({ track: { uuid: RequestUuids.language(captioning.uuid, "fr"), language: "fr", kind: "translated", status: "failed" }, failure: expect.objectContaining({ reason_code: "translation_pair_unsupported", cause: "track" }) })]);
    });

    it("asks for a new read grant when the address stopped working, a limited number of times", async () => {
        await fileAvailable();
        await drainQueue(app);

        for (let attempt = 0; attempt < 3; attempt++) {
            const all = await orders("transcribe_media");

            await deliver("transcription.transcription_failed", { request: { uuid: all.at(-1)!.payload.request.uuid }, failure: { reason_code: "media_access_denied", message: "The address no longer gives access", retryable: true, attempts: 1 } });
            await drainQueue(app);
        }

        const captioning = await app.get(PrismaService).captioning.findFirstOrThrow();

        expect(await orders("transcribe_media")).toHaveLength(3);
        expect(services.calls.filter((call) => call.path.endsWith("/grants"))).toHaveLength(3);
        expect(captioning).toMatchObject({ status: "FAILED", grantRenewals: 2, failure: { reason_code: "transcription_media_access_denied" } });
        expect((await outboxEvents(app)).at(-1)!.name).toBe("captioning_failed");
    });

    it("completes a medium without speech with no tracks", async () => {
        await fileAvailable();
        await drainQueue(app);
        await transcribed([], null);
        await drainQueue(app);

        expect((await app.get(PrismaService).captioning.findFirstOrThrow()).status).toBe("COMPLETED");
        expect(services.attachments.size).toBe(0);
        expect((await outboxEvents(app)).at(-1)!.payload).toMatchObject({ language: null, languages: [] });
    });

    it("cancels the captioning of a deleted file, and the work it had asked for", async () => {
        await fileAvailable();
        await drainQueue(app);

        const [transcribe] = await orders("transcribe_media");

        await deliver("file-manager.file_deleted", { file: { uuid: FILE } });

        expect((await app.get(PrismaService).captioning.findFirstOrThrow()).status).toBe("CANCELED");
        expect(await orders("cancel_transcription")).toEqual([expect.objectContaining({ type: "transcription.cancel_transcription", payload: expect.objectContaining({ request: { uuid: transcribe!.payload.request.uuid } }) })]);

        await transcribed();

        expect(await app.get(PrismaService).resultPart.count()).toBe(0);
    });

    it("ignores files it should not caption: other media types, no audio, or one already in progress", async () => {
        await fileAvailable(FILE, "application/pdf");
        await fileAvailable(FILE, "video/mp4", [{ key: "original", kind: "original", has_audio: false, has_video: true, size_bytes: 1 }]);
        await fileAvailable();
        await fileAvailable();

        expect(await app.get(PrismaService).captioning.count()).toBe(1);
    });

    it("takes the order caption_file and the cancellation that arrives before it", async () => {
        const first = randomUUID();
        const second = randomUUID();

        await deliver("captioning.caption_file", { request: { uuid: first, reference: "course-2026/unit-01" }, file: { uuid: FILE }, target_languages: ["pt"] });
        await deliver("captioning.cancel_captioning", { request: { uuid: second } });
        await deliver("captioning.caption_file", { request: { uuid: second }, file: { uuid: FILE } });
        await drainQueue(app, [ProcessType.CAPTIONING_START]);

        const rows = await app.get(PrismaService).captioning.findMany({ orderBy: { createdAt: "asc" } });

        expect(rows.find((row) => row.uuid === first)).toMatchObject({ status: "TRANSCRIPTION_REQUESTED", source: "order", targets: ["pt"], rendition: "audio", libraryProvider: "local", libraryExternalId: "media" });
        expect(rows.find((row) => row.uuid === second)).toMatchObject({ status: "CANCELED" });
    });

    it("sends a captioning to transcription at once, however many the transcription service already has", async () => {
        const other = "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091";

        services.files.set(other, { uuid: other, media_type: "video/mp4", renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }] });
        await app.get(PrismaService).captioning.createMany({ data: Array.from({ length: 8 }, () => ({ uuid: randomUUID(), source: "api" as const, owner: "x", fileUuid: randomUUID(), targets: [], status: "TRANSCRIBING" as const, history: [] })) });
        await fileAvailable(other);

        const outcomes = await drainQueue(app);

        expect(outcomes[0]).toMatchObject({ type: ProcessType.CAPTIONING_START, result: "succeeded" });
        expect(await orders("transcribe_media")).toHaveLength(1);
    });

    it("asks for a captioning through the API, lists it and cancels it", async () => {
        const created = await app.inject({ method: "POST", url: "/v1/captionings", headers: { ...keys.writer!.header, "content-type": "application/json" }, payload: JSON.stringify({ request: { reference: "example-100001" }, file: { uuid: FILE }, source_language: "es", target_languages: ["en", "en", "it"] }) });
        const body = JSON.parse(created.body) as Json;

        expect(created.statusCode).toBe(201);
        expect(body).toMatchObject({ status: "waiting", source: "api", source_language: "es", target_languages: ["en", "it"], file: { uuid: FILE } });

        await drainQueue(app, [ProcessType.CAPTIONING_START]);

        const [transcribe] = await orders("transcribe_media");
        const list = await app.inject({ method: "GET", url: `/v1/captionings?file_uuid=${FILE}&status=transcription_requested`, headers: keys.writer!.header });
        const canceled = await app.inject({ method: "DELETE", url: `/v1/captionings/${body.uuid}`, headers: keys.writer!.header });

        expect(transcribe!.payload.options).toEqual({ languages: ["es"] });
        expect(JSON.parse(list.body)).toMatchObject({ data: [{ uuid: body.uuid }], pagination: { page: 1, limit: 50, total: 1, totalPages: 1, hasNext: false, hasPrev: false } });
        expect((JSON.parse(list.body) as { _links: { self: { href: string } } })._links.self.href).toContain(`file_uuid=${FILE}`);
        expect([canceled.statusCode, (JSON.parse(canceled.body) as Json).status]).toEqual([202, "canceled"]);
        expect(await orders("cancel_transcription")).toHaveLength(1);
    });

    it("fails a captioning whose file no longer exists", async () => {
        await app.inject({ method: "POST", url: "/v1/captionings", headers: { ...keys.writer!.header, "content-type": "application/json" }, payload: JSON.stringify({ file: { uuid: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d" } }) });
        await drainQueue(app);

        expect(await app.get(PrismaService).captioning.findFirstOrThrow()).toMatchObject({ status: "FAILED", failure: { reason_code: "file_manager_not_found" } });
    });

    it("waits while the file manager is busy", async () => {
        services.busy = 1;
        await fileAvailable();

        const first = await drainQueue(app);
        const second = await drainQueue(app);

        expect(first[0]).toMatchObject({ result: "notYet" });
        expect(second[0]).toMatchObject({ result: "succeeded" });
    });
});
