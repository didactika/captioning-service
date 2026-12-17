import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ProcessType } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningLedger } from "../../src/modules/captionings/captioning-ledger";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import RequestUuids from "../../src/modules/captionings/request-uuids";
import { FakeServices } from "../support/fake-services";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, outboxEvents, resetDatabase } from "../support/test-application";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

describe("captionings, with the other services reached through their API", () => {
    const services = new FakeServices();
    let app: NestFastifyApplication;

    beforeAll(async () => {
        process.env.SERVICES_TRANSPORT = "api";
        process.env.DEFAULT_TARGET_LANGUAGES = "en,it";
        await services.start();
        app = await createTestApplication();
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
        delete process.env.SERVICES_TRANSPORT;
    });

    beforeEach(async () => {
        await resetDatabase(app);
        services.reset();
        services.files.set(FILE, { uuid: FILE, media_type: "video/mp4", renditions: [{ key: "original", kind: "original", has_audio: true, has_video: true, size_bytes: 9000 }] });
        services.transcript = { language: "es", segments: [{ start_ms: 0, end_ms: 1500, text: "Hola a todos." }, { start_ms: 1600, end_ms: 3000, text: "Empezamos." }] };
    });

    it("asks, polls and stores every track without a single message on the bus", async () => {
        await app.get(CaptioningsService).submitOrder({ uuid: randomUUID(), fired_at: new Date().toISOString(), request: { uuid: randomUUID(), priority: "normal" }, file: { uuid: FILE } });

        for (let round = 0; round < 6; round++) await drainQueue(app);

        const captioning = await app.get(PrismaService).captioning.findFirstOrThrow({ include: { tracks: { orderBy: { language: "asc" } } } });
        const posted = services.calls.filter((call) => call.method === "POST").map((call) => `${call.service} ${call.path}`);

        expect(captioning.status).toBe("COMPLETED");
        expect(captioning.tracks.map((track) => [track.language, track.status])).toEqual([["en", "STORED"], ["es", "STORED"], ["it", "FAILED"]]);
        expect(captioning.history).toEqual(expect.arrayContaining([expect.objectContaining({ status: "translating" }), expect.objectContaining({ status: "publishing" })]));
        expect(posted).toEqual([`fm /v1/files/${FILE}/grants`, "tr /v1/transcriptions", "tl /v1/translations"]);
        expect(services.attachments.get(FakeServices.attachmentKey(FILE, "en-auto"))!.content).toContain("en: Hola a todos.");
        expect((await outboxEvents(app)).map((event) => event.name).filter((name) => ["transcribe_media", "translate_content"].includes(name))).toEqual([]);
        expect(await app.get(PrismaService).serviceCall.count({ where: { service: "transcription", operation: "get" } })).toBeGreaterThan(0);
    });

    it("asks the translation service again, through its API, for a failed language, and reads its own request", async () => {
        await app.get(CaptioningsService).submitOrder({ uuid: randomUUID(), fired_at: new Date().toISOString(), request: { uuid: randomUUID(), priority: "normal" }, file: { uuid: FILE } });

        for (let round = 0; round < 6; round++) await drainQueue(app);

        const { uuid } = await app.get(PrismaService).captioning.findFirstOrThrow();

        expect(await app.get(CaptioningLedger).languageRetried(uuid, "it")).toMatchObject({ result: "retried" });

        for (let round = 0; round < 6; round++) await drainQueue(app);

        const posted = services.calls.filter((call) => call.method === "POST" && call.path === "/v1/translations").map((call) => call.body as { request: { uuid: string }; target_languages: string[] });
        const italian = await app.get(PrismaService).track.findFirstOrThrow({ where: { captioningUuid: uuid, language: "it" } });

        expect(posted.map((body) => body.target_languages)).toEqual([["en", "it"], ["it"]]);
        expect(posted[1]!.request.uuid).toBe(RequestUuids.retranslation(uuid, "it", 2));
        expect(italian).toMatchObject({ status: "FAILED", attempts: 2, translationUuid: RequestUuids.retranslation(uuid, "it", 2), failure: { reason_code: "translation_pair_unsupported" } });
        expect(await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "COMPLETED" });
        expect((await outboxEvents(app)).filter((event) => event.name === "captioning_completed")).toHaveLength(2);
    });

    it("sends the transcription options of the captioning to the API of the transcription service", async () => {
        const uuid = randomUUID();

        await app.get(CaptioningsService).submitOrder({ uuid: randomUUID(), fired_at: new Date().toISOString(), request: { uuid, priority: "normal" }, file: { uuid: FILE } });
        await app.get(PrismaService).captioning.update({ where: { uuid }, data: { transcriptMode: "clean", regionMaxSeconds: 45 } });
        await drainQueue(app);

        const asked = services.calls.find((call) => call.service === "tr" && call.method === "POST" && call.path === "/v1/transcriptions");

        expect(asked?.body).toMatchObject({ options: { languages: [], transcript_mode: "clean", region_max_seconds: 45 } });
    });

    it("fails the captioning when the transcription service refuses it", async () => {
        services.files.set(FILE, { uuid: FILE, media_type: "video/mp4", renditions: [] });
        await app.get(CaptioningsService).submitOrder({ uuid: randomUUID(), fired_at: new Date().toISOString(), request: { uuid: randomUUID(), priority: "normal" }, file: { uuid: FILE } });
        await drainQueue(app);

        expect(await app.get(PrismaService).captioning.findFirstOrThrow()).toMatchObject({ status: "FAILED", failure: { stage: "file_manager", reason_code: "file_manager_no_audio", retryable: false } });
    });

    it("fails the captioning when the transcription service rejects its request", async () => {
        services.transcriptionStatus = "rejected";
        await app.get(CaptioningsService).submitOrder({ uuid: randomUUID(), fired_at: new Date().toISOString(), request: { uuid: randomUUID(), priority: "normal" }, file: { uuid: FILE } });

        for (let round = 0; round < 3; round++) await drainQueue(app);

        expect(await app.get(PrismaService).captioning.findFirstOrThrow()).toMatchObject({ status: "FAILED", failure: { stage: "transcription" } });
    });

    it("does not take a request the transcription service is still preparing for a running transcription", async () => {
        services.transcriptionStatus = "prepared";
        await app.get(CaptioningsService).submitOrder({ uuid: randomUUID(), fired_at: new Date().toISOString(), request: { uuid: randomUUID(), priority: "normal" }, file: { uuid: FILE } });

        for (let round = 0; round < 3; round++) await drainQueue(app);

        expect(await app.get(PrismaService).captioning.findFirstOrThrow()).toMatchObject({ status: "TRANSCRIPTION_REQUESTED" });
    });

    it("tells transcription through its API when a captioning is canceled", async () => {
        const uuid = randomUUID();

        await app.get(CaptioningsService).submitOrder({ uuid: randomUUID(), fired_at: new Date().toISOString(), request: { uuid, priority: "normal" }, file: { uuid: FILE } });
        await drainQueue(app, [ProcessType.CAPTIONING_START]);

        const captioning = await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid } });

        expect(captioning.status).toBe("TRANSCRIPTION_REQUESTED");

        await app.get(CaptioningsService).cancelOrder(uuid);
        await drainQueue(app, [ProcessType.REMOTE_CANCELLATION]);

        expect(services.calls.filter((call) => call.method === "DELETE").map((call) => `${call.service} ${call.path}`)).toEqual([`tr /v1/transcriptions/${captioning.transcriptionUuid}`, `fm /v1/grants/${[...services.grants.keys()][0]}`]);
        expect([...services.grants.values()]).toEqual([{ revoked: true }]);
    });
});
