import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import { ProcessType } from "@prisma/client";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningLedger } from "../../src/modules/captionings/captioning-ledger";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import Failures from "../../src/modules/captionings/failures";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import RequestUuids from "../../src/modules/captionings/request-uuids";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import { FakeServices } from "../support/fake-services";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, outboxEvents, resetDatabase, writeKeys } from "../support/test-application";
import type { Json } from "../support/types/common.types";
import type { FakeSegment } from "../support/types/fake-services.types";
import type { TestKey } from "../support/types/test-application.types";

const FILE = "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

const SEGMENTS: FakeSegment[] = [
    { start_ms: 1000, end_ms: 3500, text: "Buenos días a todos." },
    { start_ms: 3800, end_ms: 7200, text: "Hoy repasamos el tema dos." },
];

/**
 * Every language of a captioning is a record with its own uuid, status and
 * history; a failed language is asked for again on its own, which reopens the
 * captioning when it had ended; and a captioning with at least one language
 * stored completes, whatever happened to the others.
 */
describe("the languages of a captioning", () => {
    const services = new FakeServices();
    let app: NestFastifyApplication;
    let prisma: PrismaService;
    let handlers: EventProcessConfig[];
    let keys: Record<string, TestKey>;

    const deliver = async (type: string, payload: Json): Promise<void> => {
        const handler = handlers.find((one) => one.type === type);

        if (!handler) throw new Error(`no handler for ${type}`);

        await handler.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
    };

    const orders = async (name: string): Promise<Json[]> => (await prisma.resilientMqOutboxEvent.findMany({ where: { type: { endsWith: `.${name}` } }, orderBy: { createdAt: "asc" } })).map((row) => row.payloadJson as Json);

    const events = async (name: string): Promise<Json[]> => (await outboxEvents(app)).filter((event) => event.name === name).map((event) => event.payload as Json);

    const asked = async (targets: string[], reference?: string): Promise<string> => {
        const answer = await app.inject({ method: "POST", url: "/v1/captionings", headers: { ...keys.writer!.header, "content-type": "application/json" }, payload: JSON.stringify({ request: { ...(reference ? { reference } : {}) }, file: { uuid: FILE }, target_languages: targets }) });
        const uuid = (JSON.parse(answer.body) as Json).uuid as string;

        await drainQueue(app);

        return uuid;
    };

    const transcribed = async (review?: Json[]): Promise<void> => {
        const transcription = (await orders("transcribe_media")).at(-1)!.request.uuid as string;

        await deliver("transcription.transcription_completed", { request: { uuid: transcription }, transcript: { language: "es", segment_count: SEGMENTS.length, sha256: SegmentFingerprint.of(SEGMENTS), part: { index: 0, count: 1 }, segments: SEGMENTS, ...(review ? { review } : {}) } });
        await drainQueue(app);
    };

    const translated = async (request: string, language: string): Promise<void> => {
        const items = SEGMENTS.map((segment) => ({ ...segment, text: `${language}: ${segment.text}` }));

        await deliver("translation.translation_completed", { request: { uuid: request }, target: { language, routes: [], item_count: items.length, sha256: SegmentFingerprint.of(items), part: { index: 0, count: 1 }, content: { type: "segments", items } } });
        await drainQueue(app);
    };

    const failedTranslation = async (request: string, language: string): Promise<void> => {
        await deliver("translation.translation_failed", { request: { uuid: request }, target_language: language, failure: { reason_code: "engine_unavailable", message: "No engine.", retryable: true } });
        await drainQueue(app);
    };

    /** A captioning completed with Spanish and English stored and French failed. */
    const completedWithFrenchFailed = async (reference?: string): Promise<string> => {
        const uuid = await asked(["en", "fr"], reference);

        await transcribed();

        const translation = (await orders("translate_content")).at(-1)!.request.uuid as string;

        await translated(translation, "en");
        await failedTranslation(translation, "fr");

        return uuid;
    };

    const retry = async (uuid: string, language: string, key: TestKey = keys.writer!) => await app.inject({ method: "POST", url: `/v1/captionings/${uuid}/languages/${language}/retry`, headers: key.header });

    const read = async (url: string, key: TestKey = keys.writer!): Promise<{ status: number; type: string; body: string }> => {
        const answer = await app.inject({ method: "GET", url, headers: key.header });

        return { status: answer.statusCode, type: String(answer.headers["content-type"] ?? ""), body: answer.body };
    };

    const list = async (query: string, key: TestKey = keys.writer!): Promise<string[]> => (JSON.parse((await read(`/v1/captionings?${query}`, key)).body) as Json).data.map((one: Json) => one.uuid as string);

    beforeAll(async () => {
        await services.start();
        app = await createTestApplication();
        prisma = app.get(PrismaService);
        keys = await writeKeys([
            { id: "writer", scopes: ["captionings:read", "captionings:write"] },
            { id: "other", scopes: ["captionings:read", "captionings:write"] },
            { id: "auditor", scopes: ["captionings:read", "captionings:read_all"] },
            { id: "reviewer", scopes: ["captionings:review"] },
        ]);
        handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
    });

    beforeEach(async () => {
        await resetDatabase(app);
        services.reset();
        services.files.set(FILE, { uuid: FILE, media_type: "video/mp4", renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }] });
    });

    it("gives every language a uuid derived from the captioning and the language, and writes its history on every move", async () => {
        const uuid = await completedWithFrenchFailed();
        const captioning = await prisma.captioning.findUniqueOrThrow({ where: { uuid }, include: { tracks: { orderBy: { language: "asc" } } } });
        const translation = captioning.translationUuid!;

        expect(captioning.status).toBe("COMPLETED");
        expect((captioning.history as Json[]).at(-1)).toMatchObject({ status: "completed", reason: "1 of 3 languages failed" });
        expect(captioning.tracks.map((track) => [track.language, track.uuid, track.status, track.attempts, track.translationUuid])).toEqual([
            ["en", RequestUuids.language(uuid, "en"), "STORED", 1, translation],
            ["es", RequestUuids.language(uuid, "es"), "STORED", 1, null],
            ["fr", RequestUuids.language(uuid, "fr"), "FAILED", 1, translation],
        ]);
        expect(captioning.tracks.map((track) => (track.history as Json[]).map((step) => [step.status, step.reason ?? null]))).toEqual([
            [["pending", null], ["ready", null], ["stored", null]],
            [["ready", null], ["stored", null]],
            [["pending", null], ["failed", "translation_engine_unavailable"]],
        ]);
        expect(captioning.tracks.every((track) => (track.history as Json[]).every((step) => !Number.isNaN(Date.parse(step.at as string))))).toBe(true);
        expect(captioning.tracks.find((track) => track.language === "es")!.content).toContain("WEBVTT");
        expect(await events("caption_failed")).toMatchObject([{ captioning: { uuid }, file: { uuid: FILE }, track: { uuid: RequestUuids.language(uuid, "fr"), language: "fr", kind: "translated", status: "failed" }, failure: { reason_code: "translation_engine_unavailable", cause: "track", retryable: false } }]);
        expect((await events("caption_published")).map((event) => event.track.uuid).sort()).toEqual([RequestUuids.language(uuid, "en"), RequestUuids.language(uuid, "es")].sort());
        expect(await events("captioning_completed")).toMatchObject([{ status: "completed", languages: [
            { uuid: RequestUuids.language(uuid, "es"), language: "es", kind: "original", status: "stored", key: "es-auto" },
            { uuid: RequestUuids.language(uuid, "en"), language: "en", kind: "translated", status: "stored", key: "en-auto" },
            { uuid: RequestUuids.language(uuid, "fr"), language: "fr", kind: "translated", status: "failed", reason_code: "translation_engine_unavailable" },
        ] }]);
    });

    it("reads one language, with the visibility of its captioning", async () => {
        const uuid = await completedWithFrenchFailed();
        const french = await read(`/v1/captionings/${uuid}/languages/fr`);

        expect(french.status).toBe(200);
        expect(JSON.parse(french.body)).toMatchObject({ uuid: RequestUuids.language(uuid, "fr"), language: "fr", kind: "translated", status: "failed", attempts: 1, content_kept: false, failure: { reason_code: "translation_engine_unavailable" }, history: [{ status: "pending" }, { status: "failed" }] });
        expect(JSON.parse((await read(`/v1/captionings/${uuid}/languages/ES`)).body)).toMatchObject({ language: "es", status: "stored", content_kept: true });
        expect((await read(`/v1/captionings/${uuid}/languages/de`)).status).toBe(404);
        expect((await read(`/v1/captionings/${uuid}/languages/not a language`)).status).toBe(404);
        expect((await read(`/v1/captionings/${uuid}/languages/fr`, keys.other!)).status).toBe(404);
        expect((await read(`/v1/captionings/${uuid}/languages/fr`, keys.auditor!)).status).toBe(200);
        expect((await read(`/v1/captionings/${uuid}/languages/fr`, keys.reviewer!)).status).toBe(403);
    });

    it("translates a failed language again from the original text, reopening the captioning, and completes it again", async () => {
        const uuid = await completedWithFrenchFailed();
        const answer = await retry(uuid, "fr");
        const request = RequestUuids.retranslation(uuid, "fr", 2);

        expect(answer.statusCode).toBe(202);
        expect(JSON.parse(answer.body)).toMatchObject({ status: "translation_requested", finished_at: null, languages: expect.arrayContaining([expect.objectContaining({ language: "fr", status: "pending", attempts: 2, failure: null, translation: { uuid: request } })]) });
        expect((JSON.parse(answer.body) as Json).history.at(-1)).toMatchObject({ status: "translation_requested", reason: "reopened: language fr retried" });

        await drainQueue(app);

        const retranslation = (await orders("translate_content")).at(-1)!;

        expect(await orders("translate_content")).toHaveLength(2);
        expect(retranslation).toMatchObject({ request: { uuid: request, reference: uuid }, source_language: "es", target_languages: ["fr"], content: { type: "segments", items: SEGMENTS.map((segment) => ({ start_ms: segment.start_ms, end_ms: segment.end_ms, text: segment.text })) } });

        await translated(request, "fr");

        const captioning = await prisma.captioning.findUniqueOrThrow({ where: { uuid }, include: { tracks: { orderBy: { language: "asc" } } } });

        expect(captioning).toMatchObject({ status: "COMPLETED", failure: null });
        expect(captioning.tracks.map((track) => [track.language, track.status])).toEqual([["en", "STORED"], ["es", "STORED"], ["fr", "STORED"]]);
        expect((captioning.tracks.find((track) => track.language === "fr")!.history as Json[]).map((step) => [step.status, step.reason ?? null])).toEqual([["pending", null], ["failed", "translation_engine_unavailable"], ["pending", "retry_requested"], ["ready", null], ["stored", null]]);
        expect(captioning.tracks.every((track) => track.content === null)).toBe(true);
        expect(services.attachments.has(FakeServices.attachmentKey(FILE, "fr-auto"))).toBe(true);
        expect((await events("captioning_completed")).map((event) => event.languages.map((language: Json) => language.status))).toEqual([["stored", "stored", "failed"], ["stored", "stored", "stored"]]);
    });

    it("stores the original again when its store failed", async () => {
        services.failing["fm PUT"] = 422;

        const uuid = await asked([]);

        await transcribed();

        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid }, include: { tracks: true } })).toMatchObject({ status: "FAILED", tracks: [{ language: "es", status: "FAILED", content: expect.stringContaining("WEBVTT") }] });

        services.failing = {};

        const answer = await retry(uuid, "es");

        expect(answer.statusCode).toBe(202);
        expect(JSON.parse(answer.body)).toMatchObject({ status: "publishing", failure: null, languages: [{ language: "es", status: "ready", attempts: 2 }] });

        await drainQueue(app);

        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid }, include: { tracks: true } })).toMatchObject({ status: "COMPLETED", tracks: [{ language: "es", status: "STORED", content: null }] });
        expect(services.attachments.has(FakeServices.attachmentKey(FILE, "es-auto"))).toBe(true);
        expect((await events("captioning_failed")).length).toBe(1);
        expect((await events("captioning_completed")).length).toBe(1);
    });

    it("refuses what cannot be retried", async () => {
        const uuid = await completedWithFrenchFailed();

        expect(JSON.parse((await retry(uuid, "en")).body)).toMatchObject({ status: 409, code: "language_not_failed" });
        expect((await retry(uuid, "de")).statusCode).toBe(404);
        expect((await retry(uuid, "fr", keys.other!)).statusCode).toBe(404);
        expect((await retry(randomUUID(), "fr")).statusCode).toBe(404);

        const failedEarly = await asked(["en"]);

        await deliver("transcription.transcription_failed", { request: { uuid: (await orders("transcribe_media")).at(-1)!.request.uuid }, failure: { reason_code: "unsupported_media", message: "No audio stream.", retryable: false } });
        await drainQueue(app);

        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid: failedEarly } })).status).toBe("FAILED");
        expect(JSON.parse((await retry(failedEarly, "en")).body)).toMatchObject({ status: 409, code: "language_not_retryable" });
        expect((await retry(failedEarly, "de")).statusCode).toBe(404);
    });

    it("refuses a language a review rejected", async () => {
        const uuid = await asked([]);

        await transcribed([{ start_ms: 12_000, end_ms: 24_000, reason: "repetition" }]);

        expect((await app.inject({ method: "POST", url: `/v1/captionings/${uuid}/reject`, headers: { authorization: keys.reviewer!.header.authorization } })).statusCode).toBe(200);
        expect(JSON.parse((await retry(uuid, "es")).body)).toMatchObject({ status: 409, code: "language_not_retryable" });
        expect(await events("caption_failed")).toMatchObject([{ track: { language: "es" }, failure: { reason_code: "review_rejected" } }]);
    });

    it("translates once when the same language is retried twice at the same time", async () => {
        const uuid = await completedWithFrenchFailed();
        const answers = await Promise.all([retry(uuid, "fr"), retry(uuid, "fr")]);

        expect(answers.map((answer) => answer.statusCode).sort()).toEqual([202, 409]);
        expect(await prisma.processQueue.count({ where: { type: ProcessType.RETRANSLATION } })).toBe(1);

        await drainQueue(app);

        expect((await orders("translate_content")).filter((order) => order.request.uuid === RequestUuids.retranslation(uuid, "fr", 2))).toHaveLength(1);
        expect((await prisma.track.findUniqueOrThrow({ where: { captioningUuid_language: { captioningUuid: uuid, language: "fr" } } })).attempts).toBe(2);
    });

    it("does not reopen a captioning whose file has another one in progress", async () => {
        const uuid = await completedWithFrenchFailed();
        const other = await asked(["en"]);

        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid: other } })).status).toBe("TRANSCRIPTION_REQUESTED");
        expect(JSON.parse((await retry(uuid, "fr")).body)).toMatchObject({ status: 409, code: "captioning_in_progress" });
        expect((await prisma.track.findUniqueOrThrow({ where: { captioningUuid_language: { captioningUuid: uuid, language: "fr" } } })).status).toBe("FAILED");
    });

    it("cancels the open languages with their captioning, each with caption_canceled", async () => {
        const uuid = await asked(["en", "fr"]);

        await transcribed();
        await app.get(CaptioningLedger).cancel(uuid);

        expect((await events("caption_canceled")).map((event) => [event.track.uuid, event.track.language, event.track.status]).sort()).toEqual([[RequestUuids.language(uuid, "en"), "en", "canceled"], [RequestUuids.language(uuid, "fr"), "fr", "canceled"]].sort());
        expect((await prisma.track.findFirstOrThrow({ where: { captioningUuid: uuid, language: "fr" } })).history).toMatchObject([{ status: "pending" }, { status: "canceled", reason: "captioning_canceled" }]);
    });

    it("answers the text of a held language to a reviewer, and content_not_kept once it is not kept", async () => {
        const uuid = await asked([]);

        await transcribed([{ start_ms: 12_000, end_ms: 24_000, reason: "repetition" }]);

        const held = await read(`/v1/captionings/${uuid}/languages/es/content`, keys.reviewer!);

        expect(held).toMatchObject({ status: 200, type: expect.stringContaining("text/vtt") });
        expect(held.body).toContain("Buenos días a todos.");
        expect((await read(`/v1/captionings/${uuid}/languages/es/content`, keys.other!)).status).toBe(404);
        expect((await read(`/v1/captionings/${uuid}/languages/es/content`)).status).toBe(200);
        expect((await read(`/v1/captionings/${uuid}/languages/fr/content`, keys.reviewer!)).status).toBe(404);

        await app.inject({ method: "POST", url: `/v1/captionings/${uuid}/approve`, headers: { authorization: keys.reviewer!.header.authorization } });
        await drainQueue(app);

        const gone = await read(`/v1/captionings/${uuid}/languages/es/content`, keys.reviewer!);

        expect(gone.status).toBe(404);
        expect(JSON.parse(gone.body)).toMatchObject({ code: "content_not_kept" });
    });

    it("finds captionings by target language, by the status of their languages and by the prefix of their reference", async () => {
        const failed = await completedWithFrenchFailed("campaign:2026_spring:unit-01");
        const english = await asked(["en"], "campaign:2026-spring:unit-02");
        const second = "7b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e";

        services.files.set(second, { uuid: second, media_type: "video/mp4", renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }] });

        const other = JSON.parse((await app.inject({ method: "POST", url: "/v1/captionings", headers: { ...keys.writer!.header, "content-type": "application/json" }, payload: JSON.stringify({ request: { reference: "campaignX2026_spring:unit-03" }, file: { uuid: second }, target_languages: ["pt"] }) })).body) as Json;

        expect(await list("language=fr")).toEqual([failed]);
        expect((await list("language=en")).sort()).toEqual([failed, english].sort());
        expect(await list("language_status=failed")).toEqual([failed]);
        expect(await list("language=fr&language_status=failed")).toEqual([failed]);
        expect(await list("language=en&language_status=failed")).toEqual([]);
        expect(await list("language_status=stored&language=es")).toEqual([failed]);
        expect((await list("reference_prefix=campaign:")).sort()).toEqual([failed, english].sort());
        expect(await list("reference_prefix=campaign:2026_")).toEqual([failed]);
        expect(await list("reference_prefix=campaign%25")).toEqual([]);
        expect(await list("reference_prefix=campaign&language=pt")).toEqual([other.uuid]);
        expect(await list("reference_prefix=campaign:&language_status=failed&status=completed")).toEqual([failed]);
        expect((await read("/v1/captionings?language_status=lost")).status).toBe(400);
        expect((await read("/v1/captionings?status=completed_with_failures")).status).toBe(400);
    });

    it("uses an index for every filter of the list", async () => {
        const plan = async (sql: string): Promise<string> => {
            const rows = await prisma.$transaction(async (client) => {
                await client.$executeRawUnsafe("SET LOCAL enable_seqscan = off");

                return await client.$queryRawUnsafe<{ "QUERY PLAN": string }[]>(`EXPLAIN ${sql}`);
            });

            return rows.map((row) => row["QUERY PLAN"]).join("\n");
        };

        expect(await plan(`SELECT "uuid" FROM "captioning"."captioning" WHERE "reference" LIKE 'campaign:2026%'`)).toContain("captioning_reference_prefix_idx");
        expect(await plan(`SELECT "uuid" FROM "captioning"."captioning" WHERE "targets" @> '["fr"]'::jsonb`)).toContain("captioning_targets_idx");
        expect(await plan(`SELECT "captioning_uuid" FROM "captioning"."track" WHERE "status" = 'FAILED' AND "language" = 'fr'`)).toContain("track_status_language_captioning_uuid_idx");
    });

    it("fails a language with the ledger and tells it once, whatever repeats", async () => {
        const uuid = await asked(["en"]);

        await transcribed();

        const ledger = app.get(CaptioningLedger);
        const failure = Failures.of("translation", "engine_unavailable", "No engine.");

        expect(await ledger.trackFailed(uuid, "en", failure)).toBe(true);
        expect(await ledger.trackFailed(uuid, "en", failure)).toBe(false);
        expect(await events("caption_failed")).toHaveLength(1);
    });
});
