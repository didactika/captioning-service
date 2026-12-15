import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import { connect, type Channel, type ChannelModel } from "amqplib";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { EventStores } from "../../src/modules/events/event-stores";
import { MessageGuard } from "../../src/modules/events/security/message-guard";
import { MessageKeys } from "../../src/modules/events/security/message-keys";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import { createTestApplication, resetDatabase } from "../support/test-application";

const BROKER = process.env.TEST_RABBITMQ_URL ?? "amqp://guest:guest@127.0.0.1:58772";
const EXCHANGE = "events-captioning-test";
const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

describe("the messages from the bus", () => {
    let app: NestFastifyApplication;
    let subscriber: OrderSubscriberService;
    let connection: ChannelModel;
    let channel: Channel;
    let queue: string;

    const send = (type: string, payload: Record<string, unknown>): void => {
        const message = { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload };

        channel.publish(EXCHANGE, type, Buffer.from(JSON.stringify(message)), { type, messageId: String(message.uuid), contentType: "application/json", persistent: true });
    };

    const until = async (check: () => Promise<boolean>): Promise<void> => {
        for (let wait = 0; wait < 100; wait++) {
            if (await check()) return;

            await new Promise((resolve) => setTimeout(resolve, 100));
        }

        throw new Error("The condition was not met in time");
    };

    beforeAll(async () => {
        app = await createTestApplication();
        queue = `captioning.inbox.test-${randomUUID().slice(0, 8)}`;

        const base = app.get(ConfigService);
        const config = new ConfigService({
            ...Object.fromEntries(["FILE_MANAGER_EVENT_NAMESPACE", "TRANSCRIPTION_EVENT_NAMESPACE", "TRANSLATION_EVENT_NAMESPACE"].map((name) => [name, base.getOrThrow(name)])),
            RABBITMQ_URL: BROKER,
            EVENT_EXCHANGE: EXCHANGE,
            EVENT_NAMESPACE: "captioning",
            EVENTS_ENABLED: true,
            EVENT_MAX_BYTES: 1024 * 1024,
            ORDER_QUEUE: queue,
            ORDER_RETRY_QUEUE: `${queue}-retry-queue`,
            ORDER_DEAD_LETTER_QUEUE: `${queue}-dead-letter-queue`,
            ORDER_PREFETCH: 4,
            ORDER_MAX_ATTEMPTS: 3,
            ORDER_RETRY_DELAY_MS: 200,
            RESILIENTMQ_METRICS_ENABLED: false,
        });

        subscriber = new OrderSubscriberService(config, new EventStores(config, app.get(PrismaService)), new MessageGuard(config, new MessageKeys(config)), app.get(CaptioningsService), app.get(InboundService));
        await subscriber.start();
        connection = await connect(BROKER);
        channel = await connection.createChannel();
    });

    afterAll(async () => {
        await subscriber.onApplicationShutdown();
        await channel.deleteQueue(queue);
        await channel.deleteQueue(`${queue}-retry-queue`);
        await channel.deleteQueue(`${queue}-dead-letter-queue`);
        await connection.close();
        await app.close();
    });

    beforeEach(async () => {
        await resetDatabase(app);
    });

    afterEach(async () => {
        await until(async () => (await channel.checkQueue(queue)).messageCount === 0 && (await channel.checkQueue(`${queue}-retry-queue`)).messageCount === 0);
        await new Promise((resolve) => setTimeout(resolve, 500));
    });

    it("binds its own orders and the events of the file manager, and applies each once", async () => {
        const prisma = app.get(PrismaService);
        const requestUuid = randomUUID();

        send("captioning.caption_file", { request: { uuid: requestUuid, reference: "course-2026/unit-01", priority: "high" }, file: { uuid: FILE }, target_languages: ["en"] });
        send("file-manager.file_available", { file: { uuid: "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091", library: { provider: "local", external_id: "media" }, name: "Lesson 02", media_type: "audio/mpeg" }, renditions: [{ key: "original", kind: "original", has_audio: true, has_video: false, size_bytes: 100 }], attachments: [] });
        await until(async () => (await prisma.resilientMqInboxEvent.count({ where: { status: "DONE" } })) === 2);

        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid: requestUuid } })).toMatchObject({ source: "order", priority: "high", targets: ["en"] });
        expect(await prisma.captioning.findFirstOrThrow({ where: { source: "event" } })).toMatchObject({ sourceLanguage: null, libraryProvider: "local", libraryExternalId: "media", rendition: "original", targets: ["en", "fr"] });
        expect(await prisma.processQueue.count({ where: { type: "CAPTIONING_START" } })).toBe(2);
    });

    it("acknowledges and ignores a message that does not follow its schema", async () => {
        const prisma = app.get(PrismaService);

        send("captioning.caption_file", { request: { uuid: "not-a-uuid" }, file: { uuid: FILE } });
        send("captioning.caption_file", { request: { uuid: randomUUID() }, file: { uuid: FILE } });
        await until(async () => (await prisma.captioning.count()) === 1);
        await new Promise((resolve) => setTimeout(resolve, 300));

        expect((await channel.checkQueue(`${queue}-dead-letter-queue`)).messageCount).toBe(0);
    });
});
