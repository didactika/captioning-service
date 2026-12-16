import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import { connect, type Channel, type ChannelModel } from "amqplib";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { EventStores } from "../../src/modules/events/event-stores";
import { MessageGuard } from "../../src/modules/events/security/message-guard";
import { MessageKeys } from "../../src/modules/events/security/message-keys";
import { DeadLetterReplay } from "../../src/modules/orders/dead-letter-replay";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import { createTestApplication, resetDatabase } from "../support/test-application";

const BROKER = process.env.TEST_RABBITMQ_URL ?? "amqp://guest:guest@127.0.0.1:58772";
const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

/**
 * Waits until a condition holds, for at most thirty seconds. The subscriber
 * writes the captioning in the transaction of its handler and marks the line of
 * the message in the inbox as done only after the handler returned, in a
 * statement of its own; under load the second can come well after the first,
 * so the test waits for both instead of reading the inbox the moment the
 * captioning appears.
 *
 * @param check - The condition.
 */
async function until(check: () => Promise<boolean>): Promise<void> {
    for (const deadline = Date.now() + 30_000; Date.now() < deadline;) {
        if (await check()) return;

        await new Promise((resolve) => setTimeout(resolve, 100));
    }

    throw new Error("The condition was not met in time");
}

describe("the replay of the dead-letter queue", () => {
    let app: NestFastifyApplication;
    let subscriber: OrderSubscriberService;
    let connection: ChannelModel;
    let channel: Channel;
    let config: ConfigService;
    const queue = `captioning.inbox.replay-${randomUUID().slice(0, 8)}`;

    beforeAll(async () => {
        app = await createTestApplication();
        await resetDatabase(app);

        const base = app.get(ConfigService);

        config = new ConfigService({
            ...Object.fromEntries(["FILE_MANAGER_EVENT_NAMESPACE", "TRANSCRIPTION_EVENT_NAMESPACE", "TRANSLATION_EVENT_NAMESPACE", "FILE_MANAGER_TRANSPORT"].map((name) => [name, base.getOrThrow(name)])),
            RABBITMQ_URL: BROKER,
            EVENT_EXCHANGE: "events-captioning-replay-test",
            EVENT_NAMESPACE: "captioning",
            EVENTS_ENABLED: true,
            EVENT_MAX_BYTES: 1024 * 1024,
            ORDER_QUEUE: queue,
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

        for (const name of [queue, `${queue}.retry`, `${queue}.dead`]) await channel.deleteQueue(name);

        await connection.close();
        await app.close();
    });

    it("sends a message that failed every attempt back to the subscriber, which applies it this time", async () => {
        const prisma = app.get(PrismaService);
        const order = randomUUID();
        const messageId = randomUUID();
        const other = randomUUID();
        const payload = { uuid: messageId, fired_at: new Date().toISOString(), request: { uuid: order }, file: { uuid: FILE }, target_languages: ["en"] };
        const deaths = { "x-death": [{ queue, reason: "rejected", count: 3 }], "x-resilientmq-attempt": 4 };

        await prisma.resilientMqInboxEvent.create({ data: { namespace: "captioning", serviceId: createHash("sha256").update(queue).update("\0").update(queue).digest("hex"), messageId, type: "captioning.caption_file", payloadJson: payload, status: "ERROR", attempt: 4 } });
        channel.sendToQueue(`${queue}.dead`, Buffer.from(JSON.stringify(payload)), { messageId, type: "captioning.caption_file", contentType: "application/json", headers: deaths });
        channel.sendToQueue(`${queue}.dead`, Buffer.from(JSON.stringify({ ...payload, uuid: other })), { messageId: other, type: "file-manager.file_deleted", contentType: "application/json", headers: deaths });

        await until(async () => (await channel.checkQueue(`${queue}.dead`)).messageCount === 2);

        const report = await new DeadLetterReplay(config, prisma).replay({ limit: 10, type: "captioning.caption_file" });

        await until(async () => await prisma.captioning.count({ where: { uuid: order } }) === 1 && await prisma.resilientMqInboxEvent.count({ where: { messageId, status: "DONE" } }) === 1);

        expect(report).toEqual({ replayed: 1, left: 1 });
        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid: order } })).toMatchObject({ status: "WAITING", fileUuid: FILE });
        expect((await channel.checkQueue(`${queue}.dead`)).messageCount).toBe(1);
        expect(await prisma.resilientMqInboxEvent.count({ where: { messageId, status: "DONE" } })).toBe(1);
    });
});
