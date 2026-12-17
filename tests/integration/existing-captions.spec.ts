import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import { createTestApplication, outboxEvents, resetDatabase, writeKeys } from "../support/test-application";
import type { TestKey } from "../support/types/test-application.types";
import RequestUuids from "../../src/modules/captionings/request-uuids";
import type { Json } from "../support/types/common.types";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

describe("a file whose automatic captions are kept", () => {
    let app: NestFastifyApplication;
    let handlers: EventProcessConfig[];
    let keys: Record<string, TestKey>;

    const deliver = async (type: string, payload: Json): Promise<void> => {
        await handlers.find((one) => one.type === type)!.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
    };

    const captioned = async (): Promise<void> => {
        const uuid = randomUUID();

        await app.get(PrismaService).captioning.create({ data: { uuid, source: "api", owner: "writer", fileUuid: FILE, targets: [], status: "COMPLETED", history: [], tracks: { create: [{ language: "es", uuid: RequestUuids.language(uuid, "es"), kind: "original", status: "STORED", key: "es-auto" }] } } });
    };

    beforeAll(async () => {
        process.env.EXISTING_AUTO_CAPTIONS = "keep";
        keys = await writeKeys([{ id: "writer", scopes: ["captionings:read", "captionings:write"] }]);
        app = await createTestApplication();
        handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
    });

    afterAll(async () => {
        await app.close();
        delete process.env.EXISTING_AUTO_CAPTIONS;
    });

    beforeEach(async () => {
        await resetDatabase(app);
    });

    it("refuses a request without force through the API, and takes it with force", async () => {
        await captioned();

        const refused = await app.inject({ method: "POST", url: "/v1/captionings", headers: { ...keys.writer!.header, "content-type": "application/json" }, payload: { file: { uuid: FILE } } });

        expect(refused.statusCode).toBe(409);
        expect(JSON.parse(refused.body)).toMatchObject({ code: "auto_captions_exist" });

        const forced = await app.inject({ method: "POST", url: "/v1/captionings", headers: { ...keys.writer!.header, "content-type": "application/json" }, payload: { file: { uuid: FILE }, force: true } });

        expect(forced.statusCode).toBe(201);
        expect(JSON.parse(forced.body)).toMatchObject({ status: "waiting" });
    });

    it("ends an order without force in captioning_failed, and starts one with force", async () => {
        await captioned();

        const refused = randomUUID();
        const forced = randomUUID();

        await deliver("captioning.caption_file", { request: { uuid: refused }, file: { uuid: FILE } });
        await deliver("captioning.caption_file", { request: { uuid: forced }, file: { uuid: FILE }, force: true });

        const prisma = app.get(PrismaService);

        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid: refused } })).toMatchObject({ status: "FAILED", failure: { stage: "request", reason_code: "request_auto_captions_exist", retryable: false } });
        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid: forced } })).status).toBe("WAITING");
        expect((await outboxEvents(app)).filter((event) => event.name === "captioning_failed").map((event) => (event.payload as Json).failure.reason_code)).toEqual(["request_auto_captions_exist"]);
        expect(await prisma.processQueue.count({ where: { details: { path: ["captioningUuid"], equals: refused } } })).toBe(0);
        expect((await outboxEvents(app)).filter((event) => event.name === "captioning_started" && (event.payload as Json).captioning.uuid === refused)).toHaveLength(0);
    });

    it("leaves alone a medium announced again, and captions one never captioned", async () => {
        await captioned();

        const available = (file: string) => ({ file: { uuid: file, library: { provider: "local", external_id: "media" }, name: "Lesson 01", media_type: "video/mp4" }, renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }], attachments: [] });

        await deliver("file-manager.file_available", available(FILE));
        await deliver("file-manager.file_available", available("9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d"));

        const started = await app.get(PrismaService).captioning.findMany({ where: { status: "WAITING" } });

        expect(started.map((one) => one.fileUuid)).toEqual(["9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d"]);
    });

    it("refuses a second captioning of a file in progress, and an order with too many languages", async () => {
        await app.get(PrismaService).captioning.create({ data: { uuid: randomUUID(), source: "api", owner: "writer", fileUuid: FILE, targets: [], status: "WAITING", history: [] } });

        const refused = await app.inject({ method: "POST", url: "/v1/captionings", headers: { ...keys.writer!.header, "content-type": "application/json" }, payload: { file: { uuid: FILE }, force: true } });
        const busy = randomUUID();
        const many = randomUUID();

        expect(refused.statusCode).toBe(409);
        expect(JSON.parse(refused.body)).toMatchObject({ code: "captioning_in_progress" });

        await deliver("captioning.caption_file", { request: { uuid: busy }, file: { uuid: FILE }, force: true });
        await deliver("captioning.caption_file", { request: { uuid: many }, file: { uuid: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d" }, target_languages: Array.from({ length: 21 }, (_, index) => `l${String.fromCharCode(97 + index)}`) });

        const prisma = app.get(PrismaService);

        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid: busy } })).toMatchObject({ status: "FAILED", failure: { reason_code: "request_captioning_in_progress", retryable: true } });
        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid: many } })).toMatchObject({ status: "FAILED", failure: { reason_code: "request_too_many_languages", retryable: false } });
    });
});
