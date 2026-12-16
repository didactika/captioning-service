import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { DistributedPublisherEventStore } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { BatchedMetricsSink } from "../../src/modules/events/batched-metrics-sink";
import { BatchedOutbox } from "../../src/modules/events/batched-outbox";
import { createTestApplication, resetDatabase } from "../support/test-application";

const NAMESPACE = "batched-outbox-test";

describe("the outbox and the metrics written in batches", () => {
    let app: NestFastifyApplication;
    let prisma: PrismaService;
    let outbox: DistributedPublisherEventStore;

    beforeAll(async () => {
        app = await createTestApplication();
        prisma = app.get(PrismaService);
        outbox = BatchedOutbox.over({} as DistributedPublisherEventStore, prisma, NAMESPACE);
    });

    beforeEach(async () => {
        await resetDatabase(app);
    });

    afterAll(async () => {
        await app.close();
    });

    const write = async (count: number): Promise<string[]> => {
        const ids = Array.from({ length: count }, () => randomUUID());

        for (const [index, messageId] of ids.entries()) {
            await prisma.resilientMqOutboxEvent.create({ data: { namespace: NAMESPACE, messageId, type: `${NAMESPACE}.example_happened`, routingKey: `${NAMESPACE}.example_happened`, payloadJson: { uuid: messageId, index }, propertiesJson: { messageId }, status: "PENDING_PUBLICATION", createdAt: new Date(Date.now() - 10_000 + index) } });
        }

        return ids;
    };

    const owner = { serviceId: "service", instanceId: "instance", leaseDurationMs: 30_000 };

    it("claims a batch oldest first in one statement, and leaves nothing for a second claim while the lease holds", async () => {
        const ids = await write(5);
        const first = await outbox.claimPendingEvents!({ ...owner, limit: 3, now: Date.now() });
        const second = await outbox.claimPendingEvents!({ ...owner, instanceId: "other", limit: 10, now: Date.now() });

        expect(first.map((claim) => claim.event.messageId)).toEqual(ids.slice(0, 3));
        expect(first[0]!.event).toMatchObject({ type: `${NAMESPACE}.example_happened`, routingKey: `${NAMESPACE}.example_happened`, payload: { uuid: ids[0], index: 0 }, properties: { messageId: ids[0] } });
        expect(second.map((claim) => claim.event.messageId)).toEqual(ids.slice(3));
        expect(await prisma.resilientMqOutboxEvent.count({ where: { namespace: NAMESPACE, status: "PUBLISHING", attempt: 1 } })).toBe(5);
    });

    it("claims again a message whose lease expired", async () => {
        const [id] = await write(1);

        await outbox.claimPendingEvents!({ ...owner, limit: 1, now: Date.now() - 60_000 });

        expect((await outbox.claimPendingEvents!({ ...owner, instanceId: "other", limit: 1, now: Date.now() })).map((claim) => claim.event.messageId)).toEqual([id]);
    });

    it("writes together the publications confirmed together, each only under its own claim", async () => {
        const ids = await write(4);
        const claims = await outbox.claimPendingEvents!({ ...owner, limit: 4, now: Date.now() });
        const now = Date.now();
        const written = await Promise.all(claims.map(async (claim, index) => await outbox.completePublishedEvent!({ ...owner, event: claim.event, fencingToken: index === 3 ? "not-the-token" : claim.fencingToken, now })));

        expect(written).toEqual([true, true, true, false]);
        expect((await prisma.resilientMqOutboxEvent.findMany({ where: { namespace: NAMESPACE, status: "PUBLISHED" }, orderBy: { createdAt: "asc" } })).map((row) => row.messageId)).toEqual(ids.slice(0, 3));
        expect(await prisma.resilientMqOutboxEvent.count({ where: { namespace: NAMESPACE, status: "PUBLISHING", messageId: ids[3] } })).toBe(1);
    });

    it("writes the metric events it was given when it is flushed", async () => {
        const sink = new BatchedMetricsSink(prisma, NAMESPACE);

        for (let index = 0; index < 3; index++) sink.emit({ name: "publish.confirmed", timestamp: Date.now(), messageId: randomUUID(), durationMs: 2.6 });

        expect(await prisma.resilientMqMetricEvent.count({ where: { namespace: NAMESPACE } })).toBe(0);

        await sink.flush();

        expect(await prisma.resilientMqMetricEvent.count({ where: { namespace: NAMESPACE, name: "publish.confirmed", durationMs: 3 } })).toBe(3);
    });
});
