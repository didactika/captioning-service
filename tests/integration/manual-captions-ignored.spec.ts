import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, resetDatabase } from "../support/test-application";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

describe("EXISTING_MANUAL_CAPTIONS=ignore", () => {
    let app: NestFastifyApplication;
    let handlers: EventProcessConfig[];

    beforeAll(async () => {
        process.env.FILE_MANAGER_TRANSPORT = "bus";
        process.env.EXISTING_MANUAL_CAPTIONS = "ignore";
        app = await createTestApplication();
        handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
        await resetDatabase(app);
    });

    afterAll(async () => {
        await app.close();
        process.env.FILE_MANAGER_TRANSPORT = "api";
        delete process.env.EXISTING_MANUAL_CAPTIONS;
    });

    it("transcribes the audio whatever captions the file has: the file manager is never asked for one", async () => {
        await handlers.find((one) => one.type === "captioning.caption_file")!.handler({ messageId: randomUUID(), type: "captioning.caption_file", payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), request: { uuid: randomUUID() }, file: { uuid: FILE }, source_language: "es", target_languages: ["en"] } } as EventMessage, {} as never);
        await drainQueue(app);

        const sent = (await app.get(PrismaService).resilientMqOutboxEvent.findMany()).map((row) => row.type);

        expect(sent).toContain("file-manager.issue_read_grant");
        expect(sent).not.toContain("file-manager.read_attachment");
    });
});
