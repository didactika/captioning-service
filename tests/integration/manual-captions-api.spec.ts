import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { FakeServices } from "../support/fake-services";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, resetDatabase } from "../support/test-application";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";
const WRITTEN = "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nBienvenidos a la primera sesión.\n\n00:00:04.500 --> 00:00:08.000\nHoy veremos el material.\n";
const WRITTEN_SEGMENTS = [{ start_ms: 1000, end_ms: 4000, text: "Bienvenidos a la primera sesión." }, { start_ms: 4500, end_ms: 8000, text: "Hoy veremos el material." }];

describe("a file with a caption a person wrote, with the file manager reached through its API", () => {
    const services = new FakeServices();
    let app: NestFastifyApplication;

    const captioned = async (order: { source_language?: string }): Promise<void> => {
        await app.get(CaptioningsService).submitOrder({ uuid: randomUUID(), fired_at: new Date().toISOString(), request: { uuid: randomUUID(), priority: "normal" }, file: { uuid: FILE }, target_languages: ["es", "en"], ...order });

        for (let round = 0; round < 6; round++) await drainQueue(app);
    };

    beforeAll(async () => {
        process.env.SERVICES_TRANSPORT = "api";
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
        services.transcript = { language: "es", segments: [{ start_ms: 0, end_ms: 1500, text: "Hola a todos." }] };
        services.attachments.set(FakeServices.attachmentKey(FILE, "es"), { origin: "manual", content: WRITTEN, label: "Español", etag: "\"written\"", language: "es" });
    });

    it("reads that caption from the API and asks for no transcription when the request tells the language", async () => {
        await captioned({ source_language: "es" });

        const captioning = await app.get(PrismaService).captioning.findFirstOrThrow({ include: { tracks: { orderBy: { language: "asc" } } } });
        const posted = services.calls.filter((call) => call.method === "POST");

        expect(captioning.status).toBe("COMPLETED");
        expect(captioning.tracks.map((track) => [track.language, track.status, track.key])).toEqual([["en", "STORED", "en-auto"], ["es", "KEPT", "es"]]);
        expect(posted.map((call) => `${call.service} ${call.path}`)).toEqual(["tl /v1/translations"]);
        expect(posted[0]!.body).toMatchObject({ source_language: "es", content: { items: WRITTEN_SEGMENTS } });
        expect(services.attachments.has(FakeServices.attachmentKey(FILE, "es-auto"))).toBe(false);
        expect(services.attachments.get(FakeServices.attachmentKey(FILE, "es"))!.content).toBe(WRITTEN);
    });

    it("reads it after the transcription when the language had to be detected", async () => {
        await captioned({});

        const captioning = await app.get(PrismaService).captioning.findFirstOrThrow({ include: { tracks: { orderBy: { language: "asc" } } } });
        const posted = services.calls.filter((call) => call.method === "POST");

        expect(captioning.tracks.map((track) => [track.language, track.status, track.key])).toEqual([["en", "STORED", "en-auto"], ["es", "KEPT", "es"]]);
        expect(posted.map((call) => `${call.service} ${call.path}`)).toEqual([`fm /v1/files/${FILE}/grants`, "tr /v1/transcriptions", "tl /v1/translations"]);
        expect(posted[2]!.body).toMatchObject({ content: { items: WRITTEN_SEGMENTS } });
        expect(services.attachments.has(FakeServices.attachmentKey(FILE, "es-auto"))).toBe(false);
    });
});
