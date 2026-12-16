import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { RevokeReadGrantBody } from "../../src/types/events/event.types";
import { ConfigService } from "@nestjs/config";
import { ProcessType } from "@prisma/client";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningLedger } from "../../src/modules/captionings/captioning-ledger";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, outboxEvents, resetDatabase } from "../support/test-application";
import type { Json } from "../support/types/common.types";

const FILE = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

describe("the read grants of a captioning that ended, revoked by the bus", () => {
    let app: NestFastifyApplication;
    let handlers: EventProcessConfig[];

    const deliver = async (type: string, payload: Json): Promise<void> => {
        const handler = handlers.find((one) => one.type === type);

        if (!handler) throw new Error(`no handler for ${type}`);

        await handler.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
    };

    const granted = async (): Promise<{ captioning: string; grant: string }> => {

        const captioning = randomUUID();
        const grant = randomUUID();

        await deliver("captioning.caption_file", { request: { uuid: captioning, priority: "normal" }, file: { uuid: FILE } });
        await drainQueue(app);
        await deliver("file-manager.read_grant_issued", { request: { uuid: randomUUID(), reference: captioning }, requester: "captioning", file: { uuid: FILE }, grant: { uuid: grant, rendition: "audio", url: "https://files.example.org/v1/content/grant-token", expires_at: new Date(Date.now() + 3_600_000).toISOString() } });

        return { captioning, grant };
    };

    beforeAll(async () => {
        process.env.DEFAULT_TARGET_LANGUAGES = "";
        process.env.FILE_MANAGER_TRANSPORT = "bus";
        process.env.FILE_MANAGER_REVOKES_BY_BUS = "true";
        app = await createTestApplication();
        handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
    });

    beforeEach(async () => {
        await resetDatabase(app);
    });

    afterAll(async () => {
        await app.close();
        process.env.FILE_MANAGER_TRANSPORT = "api";
        delete process.env.FILE_MANAGER_REVOKES_BY_BUS;
        process.env.DEFAULT_TARGET_LANGUAGES = "en,fr";
    });

    it("sends revoke_read_grant in the transaction that ends the captioning, and asks nothing of the API", async () => {
        const { captioning, grant } = await granted();

        await app.get(CaptioningLedger).cancel(captioning);

        const revoke = (await outboxEvents(app)).filter((event) => event.name === "revoke_read_grant");

        expect(revoke).toEqual([{ name: "revoke_read_grant", payload: expect.objectContaining({ request: { uuid: expect.any(String), reference: captioning }, requester: "captioning", grant: { uuid: grant } }) }]);
        expect(revoke[0]?.payload).not.toHaveProperty("file");
        expect((await app.get(PrismaService).resilientMqOutboxEvent.findFirstOrThrow({ where: { type: "file-manager.revoke_read_grant" } })).routingKey).toBe("file-manager.revoke_read_grant");
        expect(await app.get(PrismaService).processQueue.count({ where: { type: ProcessType.REMOTE_CANCELLATION } })).toBe(0);
    });

    it("names several grants in grants, at most a hundred per order, and a single one in grant", () => {
        const grants = Array.from({ length: 101 }, () => randomUUID());
        const orders = app.get(CaptioningLedger).revokeOrders({ uuid: randomUUID() }, grants).map((order) => order.body as RevokeReadGrantBody);

        expect(orders).toHaveLength(2);
        expect(orders[0]?.grants?.map((grant) => grant.uuid)).toEqual(grants.slice(0, 100));
        expect(orders[0]).not.toHaveProperty("grant");
        expect(orders[1]).toMatchObject({ grant: { uuid: grants[100] } });
        expect(orders[1]).not.toHaveProperty("grants");
    });

    it("revokes at once a grant issued after its captioning ended", async () => {
        const { captioning } = await granted();
        const late = randomUUID();

        await app.get(CaptioningLedger).cancel(captioning);
        await deliver("file-manager.read_grant_issued", { request: { uuid: randomUUID(), reference: captioning }, requester: "captioning", file: { uuid: FILE }, grant: { uuid: late, rendition: "audio", url: "https://files.example.org/v1/content/late-token", expires_at: new Date(Date.now() + 3_600_000).toISOString() } });

        const grants = (await outboxEvents(app)).filter((event) => event.name === "revoke_read_grant").map((event) => (event.payload.grant as { uuid: string }).uuid);

        expect(grants).toContain(late);
        expect((await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid: captioning } })).history).toEqual(expect.arrayContaining([expect.objectContaining({ reason: `read grant ${late} issued after the captioning ended, revoked` })]));
    });
});
