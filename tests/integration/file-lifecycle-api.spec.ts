import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ProcessType } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { FakeServices } from "../support/fake-services";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, resetDatabase } from "../support/test-application";

const FILE = "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const AUDIO = [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }];

describe("the life of a file in the file manager, through its API", () => {
    const services = new FakeServices();
    let app: NestFastifyApplication;

    const submit = async (): Promise<string> => {
        const uuid = randomUUID();

        await app.get(CaptioningsService).submitOrder({ uuid: randomUUID(), fired_at: new Date().toISOString(), request: { uuid, priority: "normal" }, file: { uuid: FILE } });

        return uuid;
    };

    beforeAll(async () => {
        await services.start();
        app = await createTestApplication();
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
    });

    beforeEach(async () => {
        await resetDatabase(app);
        services.reset();
    });

    it("reads the status of the file before anything is sent, without its renditions and without feeding the mirror, waits while it is not available, and fails when it failed", async () => {
        services.files.set(FILE, { uuid: FILE, media_type: "video/mp4", renditions: AUDIO, status: "pending_upload" });

        const uuid = await submit();

        expect((await drainQueue(app))[0]).toMatchObject({ result: "notYet", reason: "the file is pending_upload" });
        expect(services.calls.filter((call) => call.service === "tr")).toHaveLength(0);
        expect(await app.get(PrismaService).mirrorFile.count()).toBe(0);
        expect(services.calls.filter((call) => call.service === "fm" && call.method === "GET").map((call) => call.path)).toEqual([`/v1/files/${FILE}`]);

        services.files.set(FILE, { uuid: FILE, media_type: "video/mp4", renditions: AUDIO, status: "failed", failure_reason: "upload_rejected" });
        await app.get(PrismaService).$executeRawUnsafe(`UPDATE "operations"."process_queue" SET "available_at" = now() - interval '1 second'`);
        await drainQueue(app);

        expect(await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "FAILED", failure: { reason_code: "file_manager_file_failed" } });
        expect(services.calls.filter((call) => call.path.endsWith("/grants"))).toHaveLength(0);
    });

    it("reads the file once, and takes an answer that the file was deleted as such", async () => {
        services.files.set(FILE, { uuid: FILE, media_type: "video/mp4", renditions: AUDIO });

        const started = await submit();

        await drainQueue(app, [ProcessType.CAPTIONING_START]);

        expect(services.calls.filter((call) => call.service === "fm" && call.method === "GET")).toHaveLength(1);
        expect(await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid: started } })).toMatchObject({ status: "TRANSCRIPTION_REQUESTED", libraryProvider: "local", fileName: "Lesson 01" });

        await app.get(CaptioningsService).fromFileDeleted({ uuid: randomUUID(), fired_at: new Date().toISOString(), file: { uuid: FILE } });
        services.files.set(FILE, { uuid: FILE, media_type: "video/mp4", renditions: AUDIO, status: "deleted" });

        const gone = await submit();

        await drainQueue(app, [ProcessType.CAPTIONING_START]);

        expect(await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid: gone } })).toMatchObject({ status: "FAILED", failure: { reason_code: "file_manager_file_deleted", retryable: false } });
    });

    it("asks for a read grant of the audio, never for the rendition a former grant read", async () => {
        services.files.set(FILE, { uuid: FILE, media_type: "video/mp4", renditions: [...AUDIO, { key: "play_240p", kind: "video", has_audio: true, has_video: true, size_bytes: null }] });

        const uuid = await submit();

        await app.get(PrismaService).$executeRawUnsafe(`UPDATE "captioning"."captioning" SET "rendition" = 'play_240p' WHERE "uuid" = '${uuid}'`);
        await drainQueue(app, [ProcessType.CAPTIONING_START]);

        expect(services.calls.filter((call) => call.path.endsWith("/grants")).map((call) => call.body?.rendition)).toEqual(["audio"]);
        expect(await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "TRANSCRIPTION_REQUESTED", rendition: "audio" });
    });
});
