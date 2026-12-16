import { ConfigService } from "@nestjs/config";
import { connect } from "amqplib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { EventOutbox } from "../../src/modules/events/event-outbox";
import { EventPublisherService } from "../../src/modules/events/event-publisher.service";
import { EventStores } from "../../src/modules/events/event-stores";
import { UndeliveredOrders } from "../../src/modules/events/undelivered-orders";
import { runTransaction } from "../../src/database/transaction-context";
import { MessageGuard } from "../../src/modules/events/security/message-guard";
import { MessageKeys } from "../../src/modules/events/security/message-keys";
import { MessageSigner } from "../../src/modules/events/security/message-signer";
import { signingKeyFiles } from "../support/message-keys";

const BROKER = process.env.TEST_RABBITMQ_URL ?? "amqp://guest:guest@127.0.0.1:58772";

describe("the publisher", () => {
    const prisma = new PrismaService();
    const keys = signingKeyFiles();
    const settings = { EVENT_SIGNING_KEY_FILE: keys.privateKey, EVENTS_ENABLED: true, EVENT_NAMESPACE: "service-test", EVENT_MAX_BYTES: 1024 * 1024, RABBITMQ_URL: BROKER, EVENT_EXCHANGE: "events-test", PUBLISH_INTERVAL_MS: 200, PUBLISH_BATCH_SIZE: 50, RESILIENTMQ_METRICS_ENABLED: true, OUTBOX_ORDER_RETRY_MS: 60_000, OUTBOX_ORDER_MAX_ATTEMPTS: 60 };
    const config = new ConfigService(settings);

    beforeAll(async () => {
        await prisma.onModuleInit();
    });

    afterAll(async () => {
        await prisma.onModuleDestroy();
    });

    const outbox = (values: ConfigService): EventOutbox => new EventOutbox(values, new MessageSigner(new MessageKeys(values)));

    it("sends the facts of the outbox to the exchange with their routing key, once, signed", async () => {
        const connection = await connect(BROKER);
        const channel = await connection.createChannel();

        await channel.assertExchange("events-test", "topic", { durable: true });

        const { queue } = await channel.assertQueue("", { exclusive: true });

        await channel.bindQueue(queue, "events-test", "service-test.captioning_canceled");
        await runTransaction(async () => {
            await outbox(config).record([{ name: "captioning_canceled", body: { captioning: { uuid: "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", reference: "example-100001" }, file: { uuid: "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091" } } }]);
        });

        const stores = new EventStores(config, prisma);
        const publisher = new EventPublisherService(config, stores, new UndeliveredOrders(config, prisma));
        const received: { routingKey: string; body: Record<string, unknown>; messageId: string; type: string; headers: Record<string, unknown> }[] = [];

        await channel.consume(queue, (message) => {
            if (message) received.push({ routingKey: message.fields.routingKey, body: JSON.parse(message.content.toString()) as Record<string, unknown>, messageId: String(message.properties.messageId), type: String(message.properties.type), headers: message.properties.headers ?? {} });
        }, { noAck: true });
        await publisher.start();

        for (let wait = 0; wait < 50 && received.length === 0; wait++) await new Promise((resolve) => setTimeout(resolve, 200));

        await publisher.onApplicationShutdown();
        await connection.close();

        expect(received).toHaveLength(1);
        expect(received[0]).toMatchObject({ routingKey: "service-test.captioning_canceled", body: { captioning: { uuid: "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" } } });
        expect(received[0]!.body).toHaveProperty("uuid");
        expect(received[0]!.body).toHaveProperty("fired_at");
        expect(await prisma.resilientMqOutboxEvent.count({ where: { namespace: "service-test", status: "PENDING_PUBLICATION" } })).toBe(0);

        const guard = new MessageGuard(new ConfigService({ EVENT_SIGNATURE_CHECK: "require" }), new MessageKeys(new ConfigService({ EVENT_TRUSTED_KEYS_FILE: keys.trusted })));
        const delivered = { messageId: received[0]!.messageId, type: received[0]!.type, payload: received[0]!.body, properties: { headers: received[0]!.headers } };

        expect(() => guard.check(delivered)).not.toThrow();
        expect(guard.signerOf(delivered)?.name).toBe("example-signer");
    });

    it("counts a fact nobody listens to as published, instead of sending it again for ever", async () => {
        const unheard = new ConfigService({ ...settings, EVENT_NAMESPACE: "service-test-unheard" });

        await prisma.resilientMqOutboxEvent.deleteMany({ where: { namespace: "service-test-unheard" } });
        await runTransaction(async () => {
            await outbox(unheard).record([{ name: "captioning_canceled", body: { captioning: { uuid: "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", reference: "example-100001" }, file: { uuid: "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091" } } }]);
        });

        const publisher = new EventPublisherService(unheard, new EventStores(unheard, prisma), new UndeliveredOrders(unheard, prisma));
        const published = async (): Promise<number> => await prisma.resilientMqOutboxEvent.count({ where: { namespace: "service-test-unheard", status: "PUBLISHED" } });

        await publisher.start();

        for (let wait = 0; wait < 50 && await published() === 0; wait++) await new Promise((resolve) => setTimeout(resolve, 200));

        await publisher.onApplicationShutdown();

        expect(await published()).toBe(1);
        expect(await prisma.resilientMqOutboxEvent.count({ where: { namespace: "service-test-unheard", status: { not: "PUBLISHED" } } })).toBe(0);
    });

    it("gives up an order nobody takes after OUTBOX_ORDER_MAX_ATTEMPTS, instead of trying it for ever", async () => {
        const capped = new ConfigService({ ...settings, EVENT_NAMESPACE: "service-test-capped", OUTBOX_ORDER_RETRY_MS: 1000, OUTBOX_ORDER_MAX_ATTEMPTS: 2 });

        await prisma.resilientMqOutboxEvent.deleteMany({ where: { namespace: "service-test-capped" } });
        await runTransaction(async () => {
            await outbox(capped).record([{ name: "cancel_transcription", namespace: "nobody-listens", body: { request: { uuid: "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" } } }]);
        });

        const publisher = new EventPublisherService(capped, new EventStores(capped, prisma), new UndeliveredOrders(capped, prisma));
        const given = async (): Promise<number> => await prisma.resilientMqOutboxEvent.count({ where: { namespace: "service-test-capped", status: "UNDELIVERED" } });

        await publisher.start();

        for (let wait = 0; wait < 60 && await given() === 0; wait++) await new Promise((resolve) => setTimeout(resolve, 200));

        await publisher.onApplicationShutdown();

        expect(await given()).toBe(1);
        expect((await prisma.resilientMqOutboxEvent.findFirstOrThrow({ where: { namespace: "service-test-capped" } })).attempt).toBe(2);
    });

    it("refuses to write an event larger than EVENT_MAX_BYTES", async () => {
        const small = new ConfigService({ EVENTS_ENABLED: true, EVENT_NAMESPACE: "service-test", EVENT_MAX_BYTES: 64 });

        await expect(runTransaction(async () => {
            await outbox(small).record([{ name: "captioning_canceled", body: { captioning: { uuid: "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e", reference: "a reference long enough for the test" }, file: { uuid: "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091" } } }]);
        })).rejects.toThrow("over EVENT_MAX_BYTES");
    });

    it("refuses to write a fact outside the transaction of its change, unless it stands alone", async () => {
        const before = await prisma.resilientMqOutboxEvent.count();
        const event = { name: "notification_generated" as const, body: { notification: { kind: "service_access_denied" as const, severity: "error" as const, details_version: 1, details: { service: "file-manager" } } } };

        await expect(outbox(config).record([event])).rejects.toThrow("runs in the transaction of the change");
        expect(await prisma.resilientMqOutboxEvent.count()).toBe(before);

        await outbox(config).recordAlone([event]);

        const [row] = await prisma.resilientMqOutboxEvent.findMany({ orderBy: { createdAt: "desc" }, take: 1 });
        const [clock] = await prisma.$queryRaw<{ now: Date }[]>`SELECT now() AS "now"`;

        expect(Math.abs(Date.parse((row!.payloadJson as { fired_at: string }).fired_at) - clock!.now.getTime())).toBeLessThan(5_000);
        expect(await prisma.resilientMqOutboxEvent.count()).toBe(before + 1);
    });

    it("writes nothing when events are turned off", async () => {
        const before = await prisma.resilientMqOutboxEvent.count();

        await outbox(new ConfigService({ EVENTS_ENABLED: false })).recordAlone([{ name: "captioning_canceled", body: { captioning: { uuid: "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }, file: { uuid: "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091" } } }]);

        expect(await prisma.resilientMqOutboxEvent.count()).toBe(before);
    });
});
