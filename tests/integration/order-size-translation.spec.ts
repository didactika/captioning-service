import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { FakeServices } from "../support/fake-services";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, resetDatabase } from "../support/test-application";
import { AUDIO, FILE, TestBus } from "../support/test-bus";
import type { Json } from "../support/types/common.types";
import type { FakeSegment } from "../support/types/fake-services.types";

describe("orders larger than EVENT_MAX_BYTES", () => {
    const services = new FakeServices();
    let app: NestFastifyApplication;
    const bus = new TestBus(() => app);
    const long: FakeSegment[] = [{ start_ms: 0, end_ms: 60_000, text: "palabra ".repeat(700) }];

    const startTranscribed = async (): Promise<void> => {
        await bus.fileAvailable();
        await drainQueue(app);

        const captioningUuid = (await app.get(PrismaService).captioning.findFirstOrThrow()).uuid;
        const [grant] = await bus.orders("issue_read_grant");

        if (grant) await bus.deliver("file-manager.read_grant_issued", { request: { uuid: grant.payload.request.uuid, reference: captioningUuid }, requester: "captioning", file: { uuid: FILE }, grant: { uuid: randomUUID(), rendition: "audio", url: "https://files.example.org/v1/content/grant-token", expires_at: new Date(Date.now() + 3_600_000).toISOString() } });

        await drainQueue(app);
        await bus.transcribed(long);
    };

    beforeAll(async () => {
        await services.start();
        process.env.EVENT_MAX_BYTES = "4096";
        process.env.DEFAULT_TARGET_LANGUAGES = "en";
        app = await createTestApplication();
        bus.connect();
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
        delete process.env.EVENT_MAX_BYTES;
        process.env.DEFAULT_TARGET_LANGUAGES = "en,fr";
    });

    beforeEach(async () => {
        await resetDatabase(app);
        services.reset();
        services.files.set(FILE, { uuid: FILE, media_type: "video/mp4", renditions: AUDIO });
    });

    it("fails the translated tracks with translation_content_too_large and still stores the original one", async () => {
        await startTranscribed();

        const outcomes = await drainQueue(app);
        const captioning = await app.get(PrismaService).captioning.findFirstOrThrow({ include: { tracks: { orderBy: { language: "asc" } } } });

        expect(outcomes.map((outcome) => outcome.result)).not.toContain("retry");
        expect(await bus.orders("translate_content")).toHaveLength(0);
        expect(captioning.status).toBe("COMPLETED_WITH_FAILURES");
        expect(captioning.tracks.map((track) => [track.language, track.status, (track.failure as Json | null)?.reason_code ?? null])).toEqual([["en", "FAILED", "translation_content_too_large"], ["es", "STORED", null]]);
    });
});
