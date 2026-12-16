import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import { IgnoredEventError, type EventMessage } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { EventStores } from "../../src/modules/events/event-stores";
import { StorableInbox } from "../../src/modules/events/storable-inbox";
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import { FakeServices } from "../support/fake-services";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, resetDatabase } from "../support/test-application";
import { AUDIO, FILE, TestBus } from "../support/test-bus";
import type { Json } from "../support/types/common.types";
import type { FakeSegment } from "../support/types/fake-services.types";

describe("messages at the limits of their contract", () => {
    const services = new FakeServices();
    let app: NestFastifyApplication;
    const bus = new TestBus(() => app);

    beforeAll(async () => {
        await services.start();
        process.env.FILE_MANAGER_TRANSPORT = "bus";
        process.env.DEFAULT_TARGET_LANGUAGES = "en";
        app = await createTestApplication();
        bus.connect();
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
        process.env.FILE_MANAGER_TRANSPORT = "api";
        process.env.DEFAULT_TARGET_LANGUAGES = "en,fr";
    });

    beforeEach(async () => {
        await resetDatabase(app);
        services.reset();
    });

    it("sets aside, without retrying, every message the database could not store", async () => {
        const ignored = [
            ["captioning.caption_file", { request: { uuid: randomUUID(), reference: "unit\u0000one" }, file: { uuid: FILE } }],
            ["captioning.caption_file", { request: { uuid: randomUUID() }, file: { uuid: "00000000-0000-0000-0000-000000000000" } }],
            ["file-manager.file_available", { file: { uuid: FILE, library: { provider: "local", external_id: "media" }, name: "a\u0000b", media_type: "video/mp4" }, renditions: AUDIO }],
            ["file-manager.file_available", { file: { uuid: FILE, library: { provider: "p".repeat(41), external_id: "media" }, name: "Lesson", media_type: "video/mp4" }, renditions: AUDIO }],
            ["file-manager.file_available", { file: { uuid: FILE, library: { provider: "local", external_id: "media" }, name: "n".repeat(1025), media_type: "video/mp4" }, renditions: AUDIO }],
            ["file-manager.file_deleted", { file: { uuid: "00000000-0000-0000-0000-000000000000" } }],
            ["transcription.language_detected", { request: { uuid: randomUUID() }, language: "x".repeat(17) }],
            ["transcription.transcription_completed", { request: { uuid: randomUUID() }, transcript: { language: "es", segment_count: 1, sha256: "x", part: { index: 2, count: 2 }, segments: [] } }],
            ["transcription.transcription_completed", { request: { uuid: randomUUID() }, transcript: { language: "es", segment_count: 1, sha256: "x", part: { index: 0, count: 1 }, segments: [{ start_ms: -1, end_ms: 10, text: "x" }] } }],
            ["translation.translation_completed", { request: { uuid: randomUUID() }, target: { language: "en", routes: [], item_count: 0, sha256: "x", part: { index: 1, count: 1 }, content: { type: "segments", items: [] } } }],
        ] as const;

        for (const [type, payload] of ignored) await expect(bus.deliver(type, payload as Json), type).rejects.toBeInstanceOf(IgnoredEventError);

        expect(await app.get(PrismaService).captioning.count()).toBe(0);
    });

    it("captions a file whose name is as long as the file manager allows", async () => {
        await bus.fileAvailable(FILE, "n".repeat(1024));

        expect((await app.get(PrismaService).captioning.findFirstOrThrow()).fileName).toHaveLength(1024);
    });

    it("ignores an answer of the file manager whose reference names no captioning, instead of retrying it", async () => {
        const grant = { uuid: randomUUID(), rendition: "audio", url: "https://files.example.org/v1/content/grant-token", expires_at: new Date(Date.now() + 3_600_000).toISOString() };
        const failure = { reason_code: "rendition_not_found", message: "The file has no such rendition.", retryable: false };
        const answers = [
            ["file-manager.read_grant_issued", { request: { uuid: randomUUID(), reference: "course-2026/unit-01" }, requester: "captioning", file: { uuid: FILE }, grant }],
            ["file-manager.read_grant_refused", { request: { uuid: randomUUID(), reference: "course-2026/unit-01" }, requester: "captioning", file: { uuid: FILE }, failure }],
            ["file-manager.attachment_read", { request: { uuid: randomUUID(), reference: "course-2026/unit-01" }, requester: "captioning", file: { uuid: FILE }, attachment: { kind: "caption", key: "es" }, content: "WEBVTT\n" }],
            ["file-manager.attachment_read_refused", { request: { uuid: randomUUID(), reference: "course-2026/unit-01" }, requester: "captioning", file: { uuid: FILE }, failure }],
            ["file-manager.attachment_stored", { request: { uuid: randomUUID(), reference: "course-2026:es" }, requester: "captioning", file: { uuid: FILE }, attachment: { kind: "caption", key: "es-auto" } }],
            ["file-manager.attachment_refused", { request: { uuid: randomUUID(), reference: "course-2026:es" }, requester: "captioning", file: { uuid: FILE }, attachment: { kind: "caption", key: "es-auto" }, failure }],
        ] as const;

        for (const [type, payload] of answers) await expect(bus.deliver(type, payload as Json), type).resolves.toBeUndefined();
    });

    it("fails the captionings of a file whose failure reason is longer than the one kept", async () => {
        await bus.fileAvailable();
        await bus.deliver("file-manager.file_failed", { file: { uuid: FILE }, failure: { reason_code: "r".repeat(120), message: "The provider could not prepare the content." } });

        expect(await app.get(PrismaService).captioning.findFirstOrThrow()).toMatchObject({ status: "FAILED", failure: { reason_code: "file_manager_file_failed" } });
        expect((await app.get(PrismaService).mirrorFile.findFirstOrThrow()).failureReason).toHaveLength(80);
    });

    it("does not let a part out of range spoil a transcription", async () => {
        await bus.fileAvailable();
        await drainQueue(app);

        const captioningUuid = (await app.get(PrismaService).captioning.findFirstOrThrow()).uuid;
        const [grant] = await bus.orders("issue_read_grant");

        await bus.deliver("file-manager.read_grant_issued", { request: { uuid: grant!.payload.request.uuid, reference: captioningUuid }, requester: "captioning", file: { uuid: FILE }, grant: { uuid: randomUUID(), rendition: "audio", url: "https://files.example.org/v1/content/grant-token", expires_at: new Date(Date.now() + 3_600_000).toISOString() } });
        await drainQueue(app);

        const segments = [{ start_ms: 0, end_ms: 1000, text: "Hola." }, { start_ms: 1000, end_ms: 2000, text: "Adiós." }];
        const [order] = await bus.orders("transcribe_media");
        const part = (index: number, count: number, items: FakeSegment[]) => ({ request: { uuid: order!.payload.request.uuid }, transcript: { language: "es", segment_count: 2, sha256: SegmentFingerprint.of(segments), part: { index, count }, segments: items } });

        await expect(bus.deliver("transcription.transcription_completed", part(7, 2, [segments[1]!]))).rejects.toBeInstanceOf(IgnoredEventError);
        await bus.deliver("transcription.transcription_completed", part(0, 2, [segments[0]!]));
        await bus.deliver("transcription.transcription_completed", part(1, 2, [segments[1]!]));
        await drainQueue(app);

        expect((await app.get(PrismaService).captioning.findFirstOrThrow()).status).toBe("TRANSLATION_REQUESTED");
    });

    const transcribing = async (): Promise<string> => {
        await bus.fileAvailable();
        await drainQueue(app);

        const captioningUuid = (await app.get(PrismaService).captioning.findFirstOrThrow()).uuid;
        const [grant] = await bus.orders("issue_read_grant");

        await bus.deliver("file-manager.read_grant_issued", { request: { uuid: grant!.payload.request.uuid, reference: captioningUuid }, requester: "captioning", file: { uuid: FILE }, grant: { uuid: randomUUID(), rendition: "audio", url: "https://files.example.org/v1/content/grant-token", expires_at: new Date(Date.now() + 3_600_000).toISOString() } });
        await drainQueue(app);

        return (await bus.orders("transcribe_media"))[0]!.payload.request.uuid as string;
    };

    it("sets aside a message with a NUL character or broken UTF-16 anywhere, which the database could not store", async () => {
        const requestUuid = await transcribing();
        const poisoned = [
            ["transcription.transcription_completed", { request: { uuid: requestUuid }, transcript: { language: "es", segment_count: 1, sha256: "x", part: { index: 0, count: 1 }, segments: [{ start_ms: 0, end_ms: 10, text: "Hola\u0000" }] } }],
            ["transcription.transcription_failed", { request: { uuid: requestUuid }, failure: { reason_code: "media_unsupported", message: "broken \ud800 text", retryable: false } }],
            ["captioning.caption_file", { request: { uuid: randomUUID(), reference: "unit \udc00" }, file: { uuid: "7d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" } }],
            ["file-manager.file_available", { file: { uuid: FILE, library: { provider: "local", external_id: "media" }, name: "Lesson", media_type: "video/mp4" }, renditions: AUDIO, note: "\u0000" }],
        ] as const;

        for (const [type, payload] of poisoned) await expect(bus.deliver(type, payload as Json), type).rejects.toBeInstanceOf(IgnoredEventError);

        expect(await app.get(PrismaService).captioning.findFirstOrThrow()).toMatchObject({ status: "TRANSCRIPTION_REQUESTED" });
        expect(await app.get(PrismaService).resultPart.count({ where: { origin: "transcription" } })).toBe(0);
    });

    it("records in the inbox a message with a NUL character, which the store of the connector alone cannot", async () => {
        const { consumerOptions } = await new EventStores(app.get(ConfigService), app.get(PrismaService)).load();
        const claim = (event: EventMessage) => ({ event, attempt: 1, serviceId: "captioning-tests", instanceId: randomUUID(), leaseDurationMs: 60_000, now: Date.now() });
        const event = (): EventMessage => ({ messageId: randomUUID(), type: "transcription.transcription_completed", payload: { uuid: randomUUID(), text: "a\u0000b \ud800" } } as EventMessage);

        await expect(consumerOptions.store.claimConsumeEvent(claim(event()))).rejects.toThrow();
        await expect(new StorableInbox(consumerOptions.store).claimConsumeEvent(claim(event()))).resolves.toMatchObject({ outcome: "acquired" });
    });

    it("reads an order tolerantly: a field this version does not know, at any level, is dropped", async () => {
        await bus.deliver("captioning.caption_file", { request: { uuid: randomUUID(), priority: "high", channel: "example" }, file: { uuid: FILE, size_bytes: 9000 }, origin: "example" });

        expect(await app.get(PrismaService).captioning.findFirstOrThrow()).toMatchObject({ status: "WAITING", priority: "high", source: "order" });
    });

    it("keeps the newest language_detected by fired_at, whatever the order they arrive in", async () => {
        const requestUuid = await transcribing();
        const at = (seconds: number) => new Date(Date.UTC(2026, 11, 11, 9, 0, seconds)).toISOString();

        await bus.deliver("transcription.language_detected", { fired_at: at(20), request: { uuid: requestUuid }, language: "es" });
        await bus.deliver("transcription.language_detected", { fired_at: at(10), request: { uuid: requestUuid }, language: "pt" });

        expect((await app.get(PrismaService).captioning.findFirstOrThrow()).language).toBe("es");

        await bus.deliver("transcription.language_detected", { fired_at: at(30), request: { uuid: requestUuid }, language: "ca" });

        expect((await app.get(PrismaService).captioning.findFirstOrThrow()).language).toBe("ca");
    });
});
