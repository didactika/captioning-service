import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import { ProcessStatus, ProcessType } from "@prisma/client";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningLedger } from "../../src/modules/captionings/captioning-ledger";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import RequestUuids from "../../src/modules/captionings/request-uuids";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import { CaptioningSweeper } from "../../src/modules/worker/captioning-sweeper";
import { FakeServices } from "../support/fake-services";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, outboxEvents, resetDatabase, writeKeys } from "../support/test-application";
import type { Json } from "../support/types/common.types";
import type { FakeSegment } from "../support/types/fake-services.types";
import type { TestKey } from "../support/types/test-application.types";

const FILE = "4c2a9e71-0b3d-4f6e-8a15-7d9c3b2e1f40";

const SEGMENTS: FakeSegment[] = [
    { start_ms: 1000, end_ms: 3500, text: "Buenos dÃ­as a todos." },
    { start_ms: 3800, end_ms: 7200, text: "Hoy repasamos el tema dos." },
    { start_ms: 7400, end_ms: 9900, text: "Abran el cuaderno, por favor." },
];

const LOOP = { start_ms: 12_000, end_ms: 24_000, reason: "repetition" };

/**
 * A captioning whose transcription or translations reported stretches to
 * check: its tracks are held and nothing is stored until a person approves it,
 * sends it back to the transcription or rejects it; it never times out while
 * it waits.
 */
describe("a captioning that needs a review", () => {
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

    const ordered = async (targets: string[]): Promise<string> => {
        const uuid = randomUUID();

        await deliver("captioning.caption_file", { request: { uuid }, file: { uuid: FILE }, target_languages: targets });
        await drainQueue(app);

        return uuid;
    };

    const transcribed = async (review?: Json[]): Promise<void> => {
        const transcription = (await orders("transcribe_media")).at(-1)!.request.uuid as string;

        await deliver("transcription.transcription_completed", { request: { uuid: transcription }, transcript: { language: "es", segment_count: SEGMENTS.length, sha256: SegmentFingerprint.of(SEGMENTS), part: { index: 0, count: 1 }, segments: SEGMENTS, ...(review ? { review } : {}) } });
        await drainQueue(app);
    };

    const translated = async (language: string, review?: Json[]): Promise<void> => {
        const translation = (await orders("translate_content")).at(-1)!.request.uuid as string;
        const items = SEGMENTS.map((segment, index) => ({ ...segment, text: review?.some((item) => item.index === index) ? "" : `${language}: ${segment.text}` }));

        await deliver("translation.translation_completed", { request: { uuid: translation }, target: { language, routes: [], item_count: items.length, sha256: SegmentFingerprint.of(items), part: { index: 0, count: 1 }, content: { type: "segments", items }, ...(review ? { review } : {}) } });
        await drainQueue(app);
    };

    const stored = (): string[] => [...services.attachments.keys()].map((key) => key.slice(FakeServices.attachmentKey(FILE, "").length)).sort();

    const decide = async (uuid: string, decision: "approve" | "retranscribe" | "reject", key: TestKey = keys.reviewer!) => await app.inject({ method: "POST", url: `/v1/captionings/${uuid}/${decision}`, headers: key.header });

    const view = async (uuid: string): Promise<Json> => JSON.parse((await app.inject({ method: "GET", url: `/v1/captionings/${uuid}`, headers: keys.writer!.header })).body) as Json;

    beforeAll(async () => {
        await services.start();
        app = await createTestApplication();
        prisma = app.get(PrismaService);
        keys = await writeKeys([
            { id: "reviewer", scopes: ["captionings:read", "captionings:review"] },
            { id: "writer", scopes: ["captionings:read", "captionings:write", "captionings:read_all"] },
            { id: "orderer", scopes: ["captionings:read", "captionings:write"] },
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

    it("holds every track when the transcription reported a stretch, stores nothing, and stores them once approved", async () => {
        const uuid = await ordered(["en"]);

        await transcribed([LOOP]);

        expect((await prisma.track.findFirstOrThrow({ where: { captioningUuid: uuid, language: "es" } })).status).toBe("HELD");
        expect(await prisma.processQueue.count({ where: { type: ProcessType.TRACK_PUBLICATION } })).toBe(0);

        await translated("en");

        const waiting = await prisma.captioning.findUniqueOrThrow({ where: { uuid }, include: { tracks: { orderBy: { language: "asc" } } } });

        expect(waiting).toMatchObject({ status: "NEEDS_REVIEW", waitingOn: "captioning.review", deadlineAt: null, grants: [] });
        expect(waiting.tracks.map((track) => [track.language, track.status])).toEqual([["en", "HELD"], ["es", "HELD"]]);
        expect(stored()).toEqual([]);
        expect([...services.grants.values()].every((grant) => grant.revoked)).toBe(true);
        expect(await events("captioning_review_required")).toMatchObject([{ captioning: { uuid }, file: { uuid: FILE }, language: "es", review: [{ stage: "transcription", language: "es", ...LOOP }] }]);
        expect(await view(uuid)).toMatchObject({ status: "needs_review", waiting_on: "captioning.review", deadline_at: null, review: [{ stage: "transcription", language: "es", start_ms: 12_000, end_ms: 24_000, reason: "repetition" }], languages: [{ language: "es", status: "held" }, { language: "en", status: "held" }] });

        const listed = JSON.parse((await app.inject({ method: "GET", url: "/v1/captionings?status=needs_review", headers: keys.writer!.header })).body) as Json;

        expect(listed.data.map((one: Json) => one.uuid)).toEqual([uuid]);
        expect(listed.pagination.total).toBe(1);

        const approved = await decide(uuid, "approve");

        expect(approved.statusCode).toBe(202);
        expect(JSON.parse(approved.body)).toMatchObject({ uuid, status: "publishing" });

        await drainQueue(app);

        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "COMPLETED" });
        expect(stored()).toEqual(["en-auto", "es-auto"]);
        expect((await view(uuid)).history.map((step: Json) => [step.status, step.reason ?? null])).toContainEqual(["publishing", "review_approved"]);
    });

    it("holds only the translation that reported pieces, with the times of their segments, and stores the rest at once", async () => {
        const uuid = await ordered(["en", "fr"]);

        await transcribed();
        await translated("en");
        await translated("fr", [{ index: 1, reason: "broken" }, { index: 2, reason: "broken" }]);

        const captioning = await prisma.captioning.findUniqueOrThrow({ where: { uuid }, include: { tracks: { orderBy: { language: "asc" } } } });

        expect(captioning.status).toBe("NEEDS_REVIEW");
        expect(captioning.tracks.map((track) => [track.language, track.status])).toEqual([["en", "STORED"], ["es", "STORED"], ["fr", "HELD"]]);
        expect(stored()).toEqual(["en-auto", "es-auto"]);
        expect((await view(uuid)).review).toEqual([
            { stage: "translation", language: "fr", start_ms: 3800, end_ms: 7200, reason: "broken" },
            { stage: "translation", language: "fr", start_ms: 7400, end_ms: 9900, reason: "broken" },
        ]);
    });

    it("fails with review_rejected once rejected, storing nothing", async () => {
        const uuid = await ordered([]);

        await transcribed([LOOP]);

        const rejected = await decide(uuid, "reject");

        expect(rejected.statusCode).toBe(200);
        expect(JSON.parse(rejected.body)).toMatchObject({ status: "failed", failure: { stage: "review", reason_code: "review_rejected", retryable: false }, languages: [{ language: "es", status: "failed", failure: { reason_code: "review_rejected", cause: "track" } }] });

        await drainQueue(app);

        expect(stored()).toEqual([]);
        expect(await events("captioning_failed")).toMatchObject([{ captioning: { uuid }, failure: { reason_code: "review_rejected" } }]);
    });

    it("transcribes again with the options a review asks for, keeps them for every later start, and keeps the default without a body", async () => {
        const uuid = await ordered(["en"]);

        await transcribed([LOOP]);
        await translated("en");

        expect((await orders("transcribe_media")).at(-1)!.options).toEqual({ languages: [] });

        const invalid = await app.inject({ method: "POST", url: `/v1/captionings/${uuid}/retranscribe`, headers: { ...keys.reviewer!.header, "content-type": "application/json" }, payload: JSON.stringify({ transcript_mode: "tidy" }) });

        expect(invalid.statusCode).toBe(400);

        for (const region of [0, 601, "30"]) {
            const refused = await app.inject({ method: "POST", url: `/v1/captionings/${uuid}/retranscribe`, headers: { ...keys.reviewer!.header, "content-type": "application/json" }, payload: JSON.stringify({ region_max_seconds: region }) });

            expect(refused.statusCode, String(region)).toBe(400);
        }

        const answer = await app.inject({ method: "POST", url: `/v1/captionings/${uuid}/retranscribe`, headers: { ...keys.reviewer!.header, "content-type": "application/json" }, payload: JSON.stringify({ transcript_mode: "clean" }) });

        expect(answer.statusCode).toBe(202);
        expect(JSON.parse(answer.body)).toMatchObject({ status: "waiting", transcription: { uuid: null, mode: "clean", region_max_seconds: null } });
        expect((JSON.parse(answer.body) as Json).history.at(-1)).toMatchObject({ status: "waiting", reason: "a review asked to transcribe it again in clean mode; 2 tracks discarded" });

        await drainQueue(app);

        expect((await orders("transcribe_media")).at(-1)!.options).toEqual({ languages: [], transcript_mode: "clean" });
        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ transcriptMode: "clean" });

        await transcribed([LOOP]);
        await translated("en");

        const region = await app.inject({ method: "POST", url: `/v1/captionings/${uuid}/retranscribe`, headers: { ...keys.reviewer!.header, "content-type": "application/json" }, payload: JSON.stringify({ region_max_seconds: 22.5 }) });

        expect(JSON.parse(region.body)).toMatchObject({ transcription: { mode: "clean", region_max_seconds: 22.5 } });
        expect((JSON.parse(region.body) as Json).history.at(-1).reason).toBe("a review asked to transcribe it again with regions of at most 22.5 s; 2 tracks discarded");

        await drainQueue(app);

        expect((await orders("transcribe_media")).at(-1)!.options).toEqual({ languages: [], transcript_mode: "clean", region_max_seconds: 22.5 });

        await transcribed([LOOP]);
        await translated("en");

        expect((await decide(uuid, "retranscribe")).statusCode).toBe(202);

        await drainQueue(app);

        expect((await orders("transcribe_media")).at(-1)!.options).toEqual({ languages: [], transcript_mode: "clean", region_max_seconds: 22.5 });
        expect((await view(uuid)).transcription).toMatchObject({ mode: "clean", region_max_seconds: 22.5 });
    });

    it("fails with transcription_option_unsupported when the model cannot write the mode asked for", async () => {
        const uuid = await ordered([]);

        await transcribed([LOOP]);
        await app.inject({ method: "POST", url: `/v1/captionings/${uuid}/retranscribe`, headers: { ...keys.reviewer!.header, "content-type": "application/json" }, payload: JSON.stringify({ transcript_mode: "clean" }) });
        await drainQueue(app);
        await deliver("transcription.transcription_failed", { request: { uuid: (await orders("transcribe_media")).at(-1)!.request.uuid }, failure: { reason_code: "option_unsupported", message: "The model cannot write a clean transcript.", retryable: false } });

        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "FAILED", failure: { stage: "transcription", reason_code: "transcription_option_unsupported", retryable: false } });
    });

    it("fails only the held languages when rejected, and completes with the languages already stored", async () => {
        const uuid = await ordered(["en", "fr"]);

        await transcribed();
        await translated("en");
        await translated("fr", [{ index: 1, reason: "broken" }]);

        const rejected = await decide(uuid, "reject");

        expect(rejected.statusCode).toBe(200);
        expect(JSON.parse(rejected.body)).toMatchObject({ status: "completed", failure: null });
        expect((await prisma.track.findMany({ where: { captioningUuid: uuid }, orderBy: { language: "asc" } })).map((track) => [track.language, track.status, (track.failure as Json | null)?.reason_code ?? null])).toEqual([["en", "STORED", null], ["es", "STORED", null], ["fr", "FAILED", "review_rejected"]]);
        expect(await events("caption_failed")).toMatchObject([{ track: { uuid: RequestUuids.language(uuid, "fr"), language: "fr", status: "failed" }, failure: { reason_code: "review_rejected", cause: "track" } }]);
        expect(await events("captioning_completed")).toMatchObject([{ status: "completed", languages: expect.arrayContaining([expect.objectContaining({ language: "fr", status: "failed", reason_code: "review_rejected" })]) }]);
        expect(await events("captioning_failed")).toEqual([]);
        expect(stored()).toEqual(["en-auto", "es-auto"]);
    });

    it("does not hold again a language retried once a review approved the text it is translated from", async () => {
        const uuid = await ordered(["en", "fr"]);

        await transcribed([LOOP]);
        await deliver("translation.translation_failed", { request: { uuid: (await orders("translate_content")).at(-1)!.request.uuid }, target_language: "fr", failure: { reason_code: "engine_unavailable", message: "No engine.", retryable: true } });
        await translated("en");

        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).status).toBe("NEEDS_REVIEW");
        expect((await decide(uuid, "approve")).statusCode).toBe(202);

        await drainQueue(app);

        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).status).toBe("COMPLETED");
        expect((await app.inject({ method: "POST", url: `/v1/captionings/${uuid}/languages/fr/retry`, headers: keys.orderer!.header })).statusCode).toBe(404);
        expect(await app.get(CaptioningLedger).languageRetried(uuid, "fr")).toMatchObject({ result: "retried" });

        await drainQueue(app);
        await translated("fr");

        expect((await prisma.track.findMany({ where: { captioningUuid: uuid }, orderBy: { language: "asc" } })).map((track) => [track.language, track.status])).toEqual([["en", "STORED"], ["es", "STORED"], ["fr", "STORED"]]);
        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "COMPLETED" });
        expect(stored()).toEqual(["en-auto", "es-auto", "fr-auto"]);
    });

    it("starts again from a new transcription when sent back, discarding the held tracks and what was reported", async () => {
        const uuid = await ordered(["en"]);

        await transcribed([LOOP]);
        await translated("en");

        const first = (await orders("transcribe_media")).at(-1)!.request.uuid as string;
        const answer = await decide(uuid, "retranscribe");

        expect(answer.statusCode).toBe(202);
        expect(JSON.parse(answer.body)).toMatchObject({ status: "waiting", review: [], languages: [], transcription: { uuid: null }, translation: { uuid: null } });

        await drainQueue(app);

        const second = (await orders("transcribe_media")).at(-1)!.request.uuid as string;

        expect(second).not.toBe(first);
        expect(second).toBe(RequestUuids.of(uuid, "transcription", 0, 1));
        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "TRANSCRIPTION_REQUESTED", transcriptionUuid: second, retranscriptions: 1 });
        expect(await prisma.track.count({ where: { captioningUuid: uuid } })).toBe(0);

        await deliver("transcription.transcription_completed", { request: { uuid: first }, transcript: { language: "es", segment_count: SEGMENTS.length, sha256: SegmentFingerprint.of(SEGMENTS), part: { index: 0, count: 1 }, segments: SEGMENTS } });

        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).status).toBe("TRANSCRIPTION_REQUESTED");

        await transcribed();

        const translations = await orders("translate_content");

        expect(translations).toHaveLength(2);
        expect(translations[1]!.request.uuid).toBe(RequestUuids.of(uuid, "translation", 0, 1));
        expect(translations[1]!.request.uuid).not.toBe(translations[0]!.request.uuid);

        await translated("en");

        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "COMPLETED", review: [] });
        expect(stored()).toEqual(["en-auto", "es-auto"]);
        expect((await view(uuid)).history.map((step: Json) => step.status)).toEqual(["waiting", "transcription_requested", "transcribed", "translation_requested", "needs_review", "waiting", "transcription_requested", "transcribed", "translation_requested", "publishing", "completed"]);
    });

    it("refuses a decision about a captioning that does not wait for a review, or without the scope", async () => {
        const uuid = await ordered(["en"]);

        for (const decision of ["approve", "retranscribe", "reject"] as const) {
            const answer = await decide(uuid, decision);

            expect(answer.statusCode).toBe(409);
            expect(JSON.parse(answer.body)).toMatchObject({ status: 409, code: "not_in_review" });
        }

        await transcribed([LOOP]);
        await translated("en");

        for (const decision of ["approve", "retranscribe", "reject"] as const) {
            expect((await decide(uuid, decision, keys.writer!)).statusCode).toBe(403);
        }

        expect((await decide(randomUUID(), "approve")).statusCode).toBe(404);
        expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).status).toBe("NEEDS_REVIEW");
    });

    it("reads a message without review as nothing to review, and goes on as before", async () => {
        const uuid = await ordered(["en"]);

        await transcribed();
        await translated("en");

        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "COMPLETED", review: [] });
        expect((await view(uuid)).review).toEqual([]);
        expect(stored()).toEqual(["en-auto", "es-auto"]);
        expect(await events("captioning_review_required")).toEqual([]);
    });

    it("is never timed out, sent again nor failed by the sweeper while it waits", async () => {
        const uuid = await ordered(["en"]);

        await transcribed([LOOP]);
        await translated("en");
        await prisma.$executeRaw`UPDATE "captioning"."captioning" SET "deadline_at" = now() - interval '1 second', "resent_at" = now() - interval '1 hour' WHERE "uuid" = ${uuid}::uuid`;
        await prisma.resilientMqOutboxEvent.updateMany({ where: { type: "translation.translate_content" }, data: { status: "UNDELIVERED" } });

        expect(await app.get(CaptioningSweeper).sweep()).toMatchObject({ resent: 0, timedOut: 0, undelivered: 1 });
        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "NEEDS_REVIEW", failure: null });
        expect(await prisma.track.count({ where: { captioningUuid: uuid, status: "HELD" } })).toBe(2);
    });

    it("stores the held tracks once when it is approved twice at the same time", async () => {
        const uuid = await ordered(["en"]);

        await transcribed([LOOP]);
        await translated("en");

        const answers = await Promise.all([decide(uuid, "approve"), decide(uuid, "approve")]);

        expect(answers.map((answer) => answer.statusCode).sort()).toEqual([202, 409]);
        expect(await prisma.processQueue.count({ where: { type: ProcessType.TRACK_PUBLICATION, status: ProcessStatus.PENDING } })).toBe(2);

        await drainQueue(app);

        expect(services.calls.filter((call) => call.service === "fm" && call.method === "PUT").map((call) => call.path).sort()).toEqual([`/v1/files/${FILE}/attachments/caption/en-auto`, `/v1/files/${FILE}/attachments/caption/es-auto`]);
        expect(await events("caption_published")).toHaveLength(2);
        expect(await events("captioning_completed")).toHaveLength(1);
    });
});
