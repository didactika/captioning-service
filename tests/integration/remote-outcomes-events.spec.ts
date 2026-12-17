import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import { ProcessType } from "@prisma/client";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { CaptioningLedger } from "../../src/modules/captionings/captioning-ledger";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { ManualCaptionAnswers } from "../../src/modules/captionings/manual-caption-answers";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, outboxEvents, resetDatabase } from "../support/test-application";
import type { Json } from "../support/types/common.types";

const FILE = "2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a";
const SEGMENTS = [{ start_ms: 1200, end_ms: 4380, text: "Bienvenidos a la primera sesión." }];

describe("what transcription and translation tell by their events, in the words of the captioning", () => {
    let app: NestFastifyApplication;
    let handlers: EventProcessConfig[];

    const deliver = async (type: string, payload: Json): Promise<void> => {
        const handler = handlers.find((one) => one.type === type);

        if (!handler) throw new Error(`no handler for ${type}`);

        await handler.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
    };

    const ordered = async (name: string, captioning: string): Promise<string> => {
        const order = (await outboxEvents(app)).find((event) => event.name === name && (event.payload.request as { reference?: string }).reference === captioning);

        return (order!.payload.request as { uuid: string }).uuid;
    };

    const transcribing = async (targets: string[]): Promise<{ captioning: string; transcription: string }> => {
        const captioning = randomUUID();

        await deliver("captioning.caption_file", { request: { uuid: captioning, priority: "normal" }, file: { uuid: FILE }, target_languages: targets });
        await drainQueue(app);

        return { captioning, transcription: await ordered("transcribe_media", captioning) };
    };

    const translating = async (targets: string[]): Promise<{ captioning: string; translation: string }> => {
        const { captioning, transcription } = await transcribing(targets);

        await deliver("transcription.transcription_completed", { request: { uuid: transcription }, transcript: { language: "es", segment_count: 1, sha256: SegmentFingerprint.of(SEGMENTS), part: { index: 0, count: 1 }, segments: SEGMENTS } });
        await drainQueue(app, [ProcessType.TRANSCRIPT_READY]);

        return { captioning, translation: await ordered("translate_content", captioning) };
    };

    const captioningOf = async (uuid: string): Promise<Json> => await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid }, include: { tracks: { orderBy: { language: "asc" } } } }) as unknown as Json;

    beforeAll(async () => {
        process.env.FILE_MANAGER_TRANSPORT = "bus";
        process.env.TRANSCRIPTION_MEDIA_ON_DEMAND = "true";
        process.env.EXISTING_MANUAL_CAPTIONS = "ignore";
        app = await createTestApplication();
        handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
    });

    afterAll(async () => {
        await app.close();
        process.env.FILE_MANAGER_TRANSPORT = "api";
        process.env.TRANSCRIPTION_MEDIA_ON_DEMAND = "false";
        delete process.env.EXISTING_MANUAL_CAPTIONS;
    });

    beforeEach(async () => {
        await resetDatabase(app);
    });

    it("keeps the word of transcription on a rejected request, and retries what it could not finish", async () => {
        const rejected = await transcribing([]);

        await deliver("transcription.transcription_failed", { request: { uuid: rejected.transcription }, failure: { reason_code: "media_unsupported", message: "The medium has no audio stream the engine reads.", retryable: false, attempts: 0, side: "requester" } });

        expect(await captioningOf(rejected.captioning)).toMatchObject({ status: "FAILED", failure: { stage: "transcription", reason_code: "transcription_media_unsupported", retryable: false } });

        await resetDatabase(app);

        const failed = await transcribing([]);

        await deliver("transcription.transcription_failed", { request: { uuid: failed.transcription }, failure: { reason_code: "retries_exhausted", message: "The transcription could not be completed after several attempts.", retryable: false, attempts: 10, side: "service" } });

        expect(await captioningOf(failed.captioning)).toMatchObject({ status: "FAILED", failure: { stage: "transcription", reason_code: "transcription_retries_exhausted", retryable: true } });
    });

    it("shows when the transcription ended, by the clock of the database", async () => {
        const { captioning } = await translating(["en"]);
        const row = await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid: captioning } });
        const [clock] = await app.get(PrismaService).$queryRaw<{ now: Date }[]>`SELECT now() AS "now"`;
        const view = await app.get(CaptioningsService).get({ subject: "operator", source: "api", seesAll: true }, captioning);

        expect(row.transcribedAt).not.toBeNull();
        expect(Math.abs(row.transcribedAt!.getTime() - clock!.now.getTime())).toBeLessThan(5_000);
        expect(view.transcription).toEqual({ uuid: row.transcriptionUuid, finished_at: row.transcribedAt!.toISOString(), mode: null, region_max_seconds: null });
    });

    it("notes a caption of a person that arrives too late, and stamps the end of a captioning with the instant of its last step", async () => {
        const { captioning } = await transcribing([]);

        await app.get(PrismaService).$executeRaw`UPDATE "captioning"."captioning" SET "manual_caption_asked_at" = now() WHERE "uuid" = ${captioning}::uuid`;
        await app.get(ManualCaptionAnswers).keep(captioning, { found: false, reason: "no_answer" });
        await app.get(InboundService).manualCaptionAnswered(captioning, { key: "es-teacher", language: "es", content: "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHola\n" });

        const noted = await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid: captioning } });

        expect(noted.history).toEqual(expect.arrayContaining([expect.objectContaining({ reason: "the caption es-teacher written by a person arrived after the captioning had gone on without one (no_answer); it was not used" })]));

        await app.get(CaptioningLedger).cancel(captioning);

        const ended = await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid: captioning } });
        const last = (ended.history as { status: string; at: string }[]).at(-1)!;

        expect(last.status).toBe("canceled");
        expect(Math.abs(ended.finishedAt!.getTime() - Date.parse(last.at))).toBeLessThanOrEqual(1);
    });

    it("ends a partly completed translation with what was done, and names every language that failed", async () => {
        const { captioning, translation } = await translating(["en", "it"]);
        const items = [{ start_ms: 1200, end_ms: 4380, text: "Welcome to the first session." }];

        await deliver("translation.translation_completed", { request: { uuid: translation }, target: { language: "en", routes: [{ model: "example-model" }], item_count: 1, sha256: SegmentFingerprint.of(items), part: { index: 0, count: 1 }, content: { type: "segments", items } } });
        await deliver("translation.translation_request_completed", { request: { uuid: translation }, status: "partially_completed", partial: true, targets: [{ language: "en", status: "done" }, { language: "it", status: "failed", reason_code: "pair_unsupported" }] });
        await drainQueue(app, [ProcessType.TRANSLATION_READY]);

        const tracks = (await captioningOf(captioning)).tracks as Json[];

        expect(tracks.find((track) => track.language === "it")).toMatchObject({ status: "FAILED", failure: { reason_code: "translation_pair_unsupported", cause: "track" } });
        expect(tracks.find((track) => track.language === "en")!.status).toMatch(/READY|STORING/);
    });

    it("fails every language of a translation that failed whole with the failure it tells", async () => {
        const { captioning, translation } = await translating(["it", "de"]);

        await deliver("translation.translation_request_completed", { request: { uuid: translation }, status: "failed", partial: false, targets: [{ language: "it", status: "failed", reason_code: "pair_unsupported" }], failure: { reason_code: "targets_failed", message: "No target language could be translated.", retryable: false, attempts: 1 } });

        const tracks = (await captioningOf(captioning)).tracks as Json[];

        expect(tracks.find((track) => track.language === "it")!.failure).toMatchObject({ reason_code: "translation_pair_unsupported" });
        expect(tracks.find((track) => track.language === "de")!.failure).toMatchObject({ reason_code: "translation_targets_failed", cause: "track" });
    });
});
