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
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, resetDatabase } from "../support/test-application";
import type { Json } from "../support/types/common.types";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";
const HEARD = [{ start_ms: 0, end_ms: 900, text: "Hola." }];

describe("the medium given on demand, with the file manager reached through its API", () => {
    const services = new FakeServices();
    let app: NestFastifyApplication;
    let handlers: EventProcessConfig[];

    const deliver = async (type: string, payload: Json): Promise<void> => {
        await handlers.find((one) => one.type === type)!.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
    };

    const orders = async (name: string): Promise<Json[]> => (await app.get(PrismaService).resilientMqOutboxEvent.findMany({ where: { type: { endsWith: `.${name}` } }, orderBy: { createdAt: "asc" } })).map((row) => ({ type: row.type, payload: row.payloadJson as Json }));

    const captioning = async (): Promise<Json> => await app.get(PrismaService).captioning.findFirstOrThrow() as unknown as Json;

    beforeAll(async () => {
        process.env.TRANSCRIPTION_MEDIA_ON_DEMAND = "true";
        process.env.FILE_MANAGER_TRANSPORT = "api";
        await services.start();
        app = await createTestApplication();
        handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
        process.env.TRANSCRIPTION_MEDIA_ON_DEMAND = "false";
        process.env.FILE_MANAGER_TRANSPORT = "api";
    });

    beforeEach(async () => {
        await resetDatabase(app);
        services.files.set(FILE, { uuid: FILE, media_type: "video/mp4", renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1 }] });
    });

    it("sends the transcription at once without the address, gives a short grant only when the transcription service asks for it, and follows every stage", async () => {
        await deliver("captioning.caption_file", { request: { uuid: randomUUID() }, file: { uuid: FILE }, target_languages: ["en"] });
        await drainQueue(app);

        const [transcribe] = await orders("transcribe_media");
        const transcription = transcribe!.payload.request.uuid as string;

        expect(transcribe!.payload.media).toEqual({});
        expect(await captioning()).toMatchObject({ status: "TRANSCRIPTION_REQUESTED", transcriptionUuid: transcription });
        expect(await orders("provide_media")).toHaveLength(0);

        await deliver("transcription.media_requested", { request: { uuid: transcription, reference: (await captioning()).uuid }, attempt: 1 });
        await drainQueue(app);

        const [provide] = await orders("provide_media");

        expect(provide).toMatchObject({ type: "transcription.provide_media", payload: { request: { uuid: transcription }, media: { url: `https://files.example.org/v1/content/${FILE}-audio` } } });
        expect(await captioning()).toMatchObject({ status: "TRANSCRIPTION_REQUESTED", rendition: "audio" });

        await deliver("transcription.transcription_started", { request: { uuid: transcription }, transcription: { duration_seconds: 1, speech_seconds: 1, windows_total: 1 } });
        expect(await captioning()).toMatchObject({ status: "TRANSCRIBING" });

        await deliver("transcription.transcription_completed", { request: { uuid: transcription }, transcript: { language: "es", segment_count: 1, sha256: SegmentFingerprint.of(HEARD), part: { index: 0, count: 1 }, segments: HEARD } });
        await drainQueue(app);

        const [translate] = await orders("translate_content");

        expect(await captioning()).toMatchObject({ status: "TRANSLATION_REQUESTED", transcribedAt: expect.any(Date) });

        await deliver("translation.translation_started", { request: { uuid: translate!.payload.request.uuid }, translation: { source_language: "es", target_languages: ["en"], kind: "segments", units: 1 } });

        expect(((await captioning()).history as Json[]).map((step) => step.status)).toEqual(["waiting", "transcription_requested", "transcribing", "transcribed", "translation_requested", "translating"]);
    });

    it("sends every captioning at once, however many are already in the queue of the transcription service", async () => {
        const files = Array.from({ length: 12 }, () => randomUUID());

        for (const file of files) services.files.set(file, { uuid: file, media_type: "video/mp4", renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1 }] });
        for (const file of files) await deliver("captioning.caption_file", { request: { uuid: randomUUID() }, file: { uuid: file }, target_languages: ["en"] });
        await drainQueue(app);

        expect(await orders("transcribe_media")).toHaveLength(12);
        expect(await app.get(PrismaService).captioning.count({ where: { status: "TRANSCRIPTION_REQUESTED" } })).toBe(12);
    });

    it("ignores a request for the medium of a captioning that is no longer with the transcription service", async () => {
        await deliver("transcription.media_requested", { request: { uuid: randomUUID() }, attempt: 1 });
        await drainQueue(app);

        expect(await orders("provide_media")).toHaveLength(0);
    });
});
