import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { FakeServices } from "../support/fake-services";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, resetDatabase } from "../support/test-application";
import { FILE, TestBus } from "../support/test-bus";
import type { FakeSegment } from "../support/types/fake-services.types";

describe("captions larger than EVENT_MAX_BYTES, stored by the bus", () => {
    const services = new FakeServices();
    let app: NestFastifyApplication;
    const bus = new TestBus(() => app);
    const long: FakeSegment[] = [{ start_ms: 0, end_ms: 60_000, text: "palabra ".repeat(700) }];

    beforeAll(async () => {
        await services.start();
        process.env.EVENT_MAX_BYTES = "4096";
        process.env.FILE_MANAGER_TRANSPORT = "bus";
        process.env.DEFAULT_TARGET_LANGUAGES = "";
        app = await createTestApplication();
        bus.connect();
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
        delete process.env.EVENT_MAX_BYTES;
        process.env.FILE_MANAGER_TRANSPORT = "api";
        process.env.DEFAULT_TARGET_LANGUAGES = "en,fr";
    });

    beforeEach(async () => {
        await resetDatabase(app);
        services.reset();
    });

    it("fails the track with publication_caption_too_large instead of retrying the job until it is spent", async () => {
        await bus.fileAvailable();
        await drainQueue(app);

        const captioningUuid = (await app.get(PrismaService).captioning.findFirstOrThrow()).uuid;
        const [grant] = await bus.orders("issue_read_grant");

        await bus.deliver("file-manager.read_grant_issued", { request: { uuid: grant!.payload.request.uuid, reference: captioningUuid }, requester: "captioning", file: { uuid: FILE }, grant: { uuid: randomUUID(), rendition: "audio", url: "https://files.example.org/v1/content/grant-token", expires_at: new Date(Date.now() + 3_600_000).toISOString() } });
        await drainQueue(app);
        await bus.transcribed(long);

        const outcomes = await drainQueue(app);
        const captioning = await app.get(PrismaService).captioning.findFirstOrThrow({ include: { tracks: true } });

        expect(outcomes.map((outcome) => outcome.result)).not.toContain("retry");
        expect(await bus.orders("store_attachment")).toHaveLength(0);
        expect(captioning).toMatchObject({ status: "FAILED", failure: { stage: "publication", reason_code: "publication_caption_too_large", retryable: false } });
        expect(captioning.tracks.map((track) => [track.language, track.status])).toEqual([["es", "FAILED"]]);
    });
});
