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

const FILES = ["0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", "1e1f5b9f-4d66-4b54-8e68-7a7b2c3d4e5f", "2f206c0a-5e77-4c65-9f79-8b8c3d4e5f6a"];
const HEARD = [{ start_ms: 0, end_ms: 900, text: "Hola." }];

describe("the transcription slots, with one transcription and one translation in flight", () => {
    let app: NestFastifyApplication;
    let handlers: EventProcessConfig[];
    const services = new FakeServices();

    const deliver = async (type: string, payload: Json): Promise<void> => {
        await handlers.find((one) => one.type === type)!.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
    };

    const sent = async (name: string): Promise<Json[]> => (await app.get(PrismaService).resilientMqOutboxEvent.findMany({ where: { type: { endsWith: `.${name}` } }, orderBy: { createdAt: "asc" } })).map((row) => row.payloadJson as Json);

    const order = async (file: string): Promise<void> => {
        await deliver("captioning.caption_file", { request: { uuid: randomUUID() }, file: { uuid: file }, target_languages: ["en"] });
        await drainQueue(app);
    };

    const transcribed = async (transcriptionUuid: string): Promise<void> => {
        await deliver("transcription.transcription_completed", { request: { uuid: transcriptionUuid }, transcript: { language: "es", segment_count: 1, sha256: SegmentFingerprint.of(HEARD), part: { index: 0, count: 1 }, segments: HEARD } });
        await drainQueue(app);
    };

    beforeAll(async () => {
        process.env.TRANSCRIPTION_MAX_IN_FLIGHT = "1";
        process.env.TRANSLATION_MAX_IN_FLIGHT = "1";
        await services.start();
        app = await createTestApplication();
        handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
        delete process.env.TRANSCRIPTION_MAX_IN_FLIGHT;
        delete process.env.TRANSLATION_MAX_IN_FLIGHT;
    });

    beforeEach(async () => {
        await resetDatabase(app);

        for (const file of FILES) services.files.set(file, { uuid: file, media_type: "video/mp4", renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1 }] });
    });

    it("frees the slot of a captioning once its transcript arrived whole, even while it waits for a translation slot", async () => {
        await order(FILES[0]!);
        await order(FILES[1]!);
        expect(await sent("transcribe_media")).toHaveLength(1);

        await transcribed((await sent("transcribe_media"))[0]!.request.uuid);
        expect(await sent("translate_content")).toHaveLength(1);
        expect(await sent("transcribe_media")).toHaveLength(2);

        await transcribed((await sent("transcribe_media"))[1]!.request.uuid);
        expect(await sent("translate_content")).toHaveLength(1);

        const waiting = await app.get(PrismaService).captioning.findFirstOrThrow({ where: { fileUuid: FILES[1]! } });

        expect(waiting).toMatchObject({ status: "TRANSCRIBING", transcribedAt: expect.any(Date) });

        await order(FILES[2]!);

        expect(await sent("transcribe_media")).toHaveLength(3);
    });
});
