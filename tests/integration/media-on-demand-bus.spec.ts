import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import { FakeServices } from "../support/fake-services";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, resetDatabase } from "../support/test-application";
import type { Json } from "../support/types/common.types";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

describe("the medium given on demand, with the file manager on the bus", () => {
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
        process.env.FILE_MANAGER_TRANSPORT = "bus";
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

    it("asks the file manager for the grant by an order only when the transcription service asks for the medium, and gives its address", async () => {
        await deliver("captioning.caption_file", { request: { uuid: randomUUID() }, file: { uuid: FILE }, target_languages: ["en"] });
        await drainQueue(app);

        const [transcribe] = await orders("transcribe_media");
        const transcription = transcribe!.payload.request.uuid as string;
        const captioningUuid = (await captioning()).uuid as string;

        expect(await orders("issue_read_grant")).toHaveLength(0);

        await deliver("transcription.media_requested", { request: { uuid: transcription, reference: captioningUuid }, attempt: 1 });
        await drainQueue(app);

        const [grant] = await orders("issue_read_grant");

        expect(grant).toMatchObject({ payload: { request: { reference: captioningUuid }, rendition: "audio", expires_in_seconds: 3600 } });

        await deliver("file-manager.read_grant_issued", { request: { uuid: grant!.payload.request.uuid, reference: captioningUuid }, requester: "captioning", file: { uuid: FILE }, grant: { uuid: randomUUID(), rendition: "audio", url: "https://files.example.org/v1/content/grant-token", expires_at: new Date(Date.now() + 3_600_000).toISOString() } });
        await drainQueue(app);

        expect(await orders("provide_media")).toMatchObject([{ payload: { request: { uuid: transcription }, media: { url: "https://files.example.org/v1/content/grant-token" } } }]);
    });
});
