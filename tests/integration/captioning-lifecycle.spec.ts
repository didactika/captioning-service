import type { NestFastifyApplication } from "@nestjs/platform-fastify";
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
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import { CaptioningSweeper } from "../../src/modules/worker/captioning-sweeper";
import { RetentionRunner } from "../../src/modules/worker/runners/retention.runner";
import { FakeServices } from "../support/fake-services";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, outboxEvents, resetDatabase, writeKeys } from "../support/test-application";
import type { Json } from "../support/types/common.types";
import type { FakeSegment } from "../support/types/fake-services.types";
import type { TestKey } from "../support/types/test-application.types";

const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

const SEGMENTS: FakeSegment[] = [
    { start_ms: 1200, end_ms: 4380, text: "Bienvenidos a la primera sesión." },
    { start_ms: 4600, end_ms: 8120, text: "Empezamos con la lista de lecturas." },
];

/**
 * The life of a captioning on the bus: its deadlines, its parts delivered at
 * once, the cancellations it did not ask for, one captioning per file, the
 * targets the translation forgets, how it ends, and what is left after it.
 */
describe("the life of a captioning on the bus", () => {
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

    const orders = async (name: string): Promise<Json[]> => (await prisma.resilientMqOutboxEvent.findMany({ where: { type: { endsWith: `.${name}` } }, orderBy: { createdAt: "asc" } })).map((row) => ({ type: row.type, payload: row.payloadJson as Json }));

    const ordered = async (targets: string[] = ["en", "fr"], uuid = randomUUID()): Promise<string> => {
        await deliver("captioning.caption_file", { request: { uuid }, file: { uuid: FILE }, target_languages: targets });
        await drainQueue(app);

        return uuid;
    };

    const transcriptionOf = async (): Promise<string> => (await orders("transcribe_media")).at(-1)!.payload.request.uuid as string;

    const transcribed = async (segments: FakeSegment[] = SEGMENTS): Promise<void> => {
        await deliver("transcription.transcription_completed", { request: { uuid: await transcriptionOf() }, transcript: { language: "es", segment_count: segments.length, sha256: SegmentFingerprint.of(segments), part: { index: 0, count: 1 }, segments } });
        await drainQueue(app);
    };

    const translationDone = async (requestUuid: string, language: string): Promise<void> => {
        const items = SEGMENTS.map((segment) => ({ ...segment, text: `${language}: ${segment.text}` }));

        await deliver("translation.translation_completed", { request: { uuid: requestUuid }, target: { language, routes: [], item_count: items.length, sha256: SegmentFingerprint.of(items), part: { index: 0, count: 1 }, content: { type: "segments", items } } });
        await drainQueue(app);
    };

    const pastDeadline = async (uuid: string): Promise<void> => {
        await prisma.$executeRaw`UPDATE "captioning"."captioning" SET "deadline_at" = now() - interval '1 second' WHERE "uuid" = ${uuid}::uuid`;
    };

    beforeAll(async () => {
        await services.start();
        app = await createTestApplication();
        prisma = app.get(PrismaService);
        keys = await writeKeys([{ id: "writer", scopes: ["captionings:write", "captionings:read", "captionings:read_all"] }]);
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

    describe("deadlines", () => {
        it("writes a deadline on every move, by the clock of the database, and shows it with what the captioning waits for", async () => {
            const waiting = randomUUID();

            await deliver("captioning.caption_file", { request: { uuid: waiting }, file: { uuid: "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091" } });

            const created = await prisma.captioning.findUniqueOrThrow({ where: { uuid: waiting } });

            expect(created).toMatchObject({ status: "WAITING", waitingOn: "captioning.job" });
            expect((created.deadlineAt!.getTime() - created.lastProgressAt!.getTime()) / 1000).toBe(21_600);

            const uuid = await ordered();
            const captioning = await prisma.captioning.findUniqueOrThrow({ where: { uuid } });
            const seconds = (captioning.deadlineAt!.getTime() - captioning.lastProgressAt!.getTime()) / 1000;

            expect(captioning).toMatchObject({ status: "TRANSCRIPTION_REQUESTED", waitingOn: "transcription.queue", resentAt: null });
            expect(seconds).toBe(259_200);

            const view = JSON.parse((await app.inject({ method: "GET", url: `/v1/captionings/${uuid}`, headers: keys.writer!.header })).body) as Json;

            expect(view).toMatchObject({ status: "transcription_requested", waiting_on: "transcription.queue", deadline_at: captioning.deadlineAt!.toISOString(), last_progress_at: captioning.lastProgressAt!.toISOString() });
        });

        it("sends the same order again once past its deadline, and fails with transcription_timeout past the next", async () => {
            const uuid = await ordered();
            const transcription = await transcriptionOf();

            await pastDeadline(uuid);

            expect(await app.get(CaptioningSweeper).sweep()).toMatchObject({ resent: 1, timedOut: 0 });

            const sent = await orders("transcribe_media");

            expect(sent).toHaveLength(2);
            expect(sent[1]!.payload).toMatchObject({ request: sent[0]!.payload.request, media: sent[0]!.payload.media });
            expect(sent[1]!.payload.uuid).not.toBe(sent[0]!.payload.uuid);
            expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).resentAt).not.toBeNull();
            expect(await app.get(CaptioningSweeper).sweep()).toMatchObject({ resent: 0, timedOut: 0 });

            await pastDeadline(uuid);

            expect(await app.get(CaptioningSweeper).sweep()).toMatchObject({ timedOut: 1 });
            expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "FAILED", deadlineAt: null, failure: { stage: "transcription", reason_code: "transcription_timeout", retryable: true } });
            expect((await orders("cancel_transcription")).map((order) => order.payload.request.uuid)).toEqual([transcription]);
        });

        it("starts the deadline again on every sign of progress, and forgets that the order was sent again", async () => {
            const uuid = await ordered();

            await pastDeadline(uuid);
            await app.get(CaptioningSweeper).sweep();
            await prisma.$executeRaw`UPDATE "captioning"."captioning" SET "deadline_at" = now() + interval '1 minute' WHERE "uuid" = ${uuid}::uuid`;
            await deliver("transcription.media_requested", { request: { uuid: await transcriptionOf() }, attempt: 1 });

            const captioning = await prisma.captioning.findUniqueOrThrow({ where: { uuid } });

            expect(captioning).toMatchObject({ resentAt: null, waitingOn: "transcription.media" });
            expect(captioning.deadlineAt!.getTime() - Date.now()).toBeGreaterThan(259_000_000);
        });

        it("times out a translation without failing what was stored: its translated tracks fail and the captioning completes with failures", async () => {
            const uuid = await ordered(["en"]);

            await transcribed();
            await pastDeadline(uuid);
            await app.get(CaptioningSweeper).sweep();
            await pastDeadline(uuid);
            await app.get(CaptioningSweeper).sweep();

            const captioning = await prisma.captioning.findUniqueOrThrow({ where: { uuid }, include: { tracks: { orderBy: { language: "asc" } } } });

            expect(captioning.status).toBe("COMPLETED_WITH_FAILURES");
            expect(captioning.tracks.map((track) => [track.language, track.status, (track.failure as Json | null)?.reason_code ?? null])).toEqual([["en", "FAILED", "translation_timeout"], ["es", "STORED", null]]);
            expect(await orders("translate_content")).toHaveLength(2);
        });

        it("fails the stage of an order nobody took, once the publisher gave it up", async () => {
            const uuid = await ordered();

            await prisma.resilientMqOutboxEvent.updateMany({ where: { type: "transcription.transcribe_media" }, data: { status: "UNDELIVERED" } });

            expect(await app.get(CaptioningSweeper).sweep()).toMatchObject({ undelivered: 1 });
            expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "FAILED", failure: { reason_code: "transcription_order_undelivered" } });
            expect(await prisma.resilientMqOutboxEvent.count({ where: { type: "transcription.transcribe_media", status: "ABANDONED" } })).toBe(1);
            expect(await app.get(CaptioningSweeper).sweep()).toMatchObject({ undelivered: 0 });
        });
    });

    describe("parts", () => {
        it("moves once every part arrived, even when they all arrive at the same instant", async () => {
            for (let round = 0; round < 5; round++) {
                await resetDatabase(app);

                const uuid = await ordered();
                const transcription = await transcriptionOf();
                const segments = Array.from({ length: 8 }, (_, index) => ({ start_ms: index * 1000, end_ms: index * 1000 + 900, text: `Frase ${index}.` }));
                const sha256 = SegmentFingerprint.of(segments);

                await Promise.all(segments.map((segment, index) => app.get(InboundService).transcriptionPart(transcription, { index, count: 8, language: "es", sha256, segments: [segment], model: null })));

                expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).status).toBe("TRANSCRIBED");
                expect(await prisma.processQueue.count({ where: { type: ProcessType.TRANSCRIPT_READY } })).toBe(1);
            }
        });

        it("moves, from the sweep, a captioning whose parts are all there and whose status did not", async () => {
            const uuid = await ordered();

            await prisma.resultPart.createMany({ data: [0, 1].map((index) => ({ captioningUuid: uuid, origin: "transcription", index, count: 2, payload: { language: "es", sha256: SegmentFingerprint.of(SEGMENTS), model: null, segments: [SEGMENTS[index]!] } as object })) });
            await prisma.$transaction([
                prisma.$executeRaw`SET LOCAL session_replication_role = replica`,
                prisma.$executeRaw`UPDATE "captioning"."captioning" SET "updated_at" = now() - interval '2 minutes' WHERE "uuid" = ${uuid}::uuid`,
            ]);

            expect(await app.get(CaptioningSweeper).sweep()).toMatchObject({ reconciled: 1 });
            expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).status).toBe("TRANSCRIBED");

            await drainQueue(app);

            expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).status).toBe("TRANSLATION_REQUESTED");
        });

        it("joins a result of many parts a page at a time", async () => {
            const uuid = await ordered([]);
            const transcription = await transcriptionOf();
            const segments = Array.from({ length: 40 }, (_, index) => ({ start_ms: index * 1000, end_ms: index * 1000 + 900, text: `Frase ${index}.` }));
            const sha256 = SegmentFingerprint.of(segments);

            for (const [index, segment] of segments.reverse().entries()) await app.get(InboundService).transcriptionPart(transcription, { index: 39 - index, count: 40, language: "es", sha256, segments: [segment], model: null });

            await drainQueue(app);

            const track = await prisma.track.findFirstOrThrow({ where: { captioningUuid: uuid } });

            expect(track.status).toBe("STORED");
            expect(services.attachments.get(FakeServices.attachmentKey(FILE, "es-auto"))!.content.match(/-->/g)).toHaveLength(40);
        });
    });

    describe("cancellations nobody here asked for", () => {
        it("fails the captioning with transcription_canceled, and ignores the cancellation it asked for", async () => {
            const uuid = await ordered();

            await deliver("transcription.transcription_canceled", { request: { uuid: await transcriptionOf() } });

            expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "FAILED", failure: { reason_code: "transcription_canceled", retryable: true } });

            const other = await ordered(["en"], randomUUID());

            await app.get(CaptioningsService).cancelOrder(other);

            const events = (await outboxEvents(app)).length;

            await deliver("transcription.transcription_canceled", { request: { uuid: await transcriptionOf() } });

            expect((await prisma.captioning.findUniqueOrThrow({ where: { uuid: other } })).status).toBe("CANCELED");
            expect((await outboxEvents(app)).length).toBe(events);
        });

        it("fails the open translations with translation_canceled and completes with what was stored", async () => {
            const uuid = await ordered(["en"]);

            await transcribed();
            await deliver("translation.translation_canceled", { request: { uuid: (await orders("translate_content"))[0]!.payload.request.uuid } });

            const captioning = await prisma.captioning.findUniqueOrThrow({ where: { uuid }, include: { tracks: { orderBy: { language: "asc" } } } });

            expect(captioning.status).toBe("COMPLETED_WITH_FAILURES");
            expect(captioning.tracks.map((track) => [track.language, track.status, (track.failure as Json | null)?.reason_code ?? null])).toEqual([["en", "FAILED", "translation_canceled"], ["es", "STORED", null]]);
        });
    });

    describe("one captioning per file", () => {
        it("lets only one of several requests at once start, and refuses the others as captioning_in_progress", async () => {
            const answers = await Promise.all(Array.from({ length: 6 }, () => app.inject({ method: "POST", url: "/v1/captionings", headers: { ...keys.writer!.header, "content-type": "application/json" }, payload: { file: { uuid: FILE } } })));

            expect(answers.filter((answer) => answer.statusCode === 202 || answer.statusCode === 201)).toHaveLength(1);
            expect(answers.filter((answer) => answer.statusCode === 409).map((answer) => (JSON.parse(answer.body) as Json).code)).toEqual(Array(5).fill("captioning_in_progress"));
            expect(await prisma.captioning.count({ where: { fileUuid: FILE } })).toBe(1);
        });

        it("refuses in the database a second captioning in progress written by any path", async () => {
            await prisma.captioning.create({ data: { uuid: randomUUID(), source: "api", owner: "writer", fileUuid: FILE, targets: [], status: "PUBLISHING", history: [] } });

            await expect(prisma.captioning.create({ data: { uuid: randomUUID(), source: "api", owner: "writer", fileUuid: FILE, targets: [], status: "WAITING", history: [] } })).rejects.toThrow();
        });
    });

    describe("how it ends", () => {
        it("fails a target language the translation never named with translation_not_reported, instead of waiting for ever", async () => {
            const uuid = await ordered(["en", "fr"]);

            await transcribed();

            const translation = (await orders("translate_content"))[0]!.payload.request.uuid as string;

            await translationDone(translation, "en");
            await deliver("translation.translation_request_completed", { request: { uuid: translation }, status: "completed", targets: [{ language: "en", status: "done" }] });
            await drainQueue(app);

            const captioning = await prisma.captioning.findUniqueOrThrow({ where: { uuid }, include: { tracks: { orderBy: { language: "asc" } } } });

            expect(captioning.status).toBe("COMPLETED_WITH_FAILURES");
            expect(captioning.tracks.find((track) => track.language === "fr")!.failure).toMatchObject({ reason_code: "translation_not_reported", cause: "track" });
        });

        it("fails with the reason of its strongest track when none was stored, not with no_track_stored", async () => {
            const uuid = await ordered(["en"]);

            services.failing = { "fm PUT": 422 };
            await transcribed();
            await deliver("translation.translation_failed", { request: { uuid: (await orders("translate_content"))[0]!.payload.request.uuid }, failure: { reason_code: "engine_unavailable", message: "No engine.", retryable: true } });

            const captioning = await prisma.captioning.findUniqueOrThrow({ where: { uuid }, include: { tracks: { orderBy: { language: "asc" } } } });

            expect(captioning).toMatchObject({ status: "FAILED", failure: { stage: "publication", reason_code: "publication_rejected", retryable: false } });
            expect(captioning.tracks.map((track) => [track.language, (track.failure as Json).reason_code, (track.failure as Json).retryable, (track.failure as Json).cause])).toEqual([["en", "translation_engine_unavailable", false, "track"], ["es", "publication_rejected", false, "track"]]);
        });

        it("checks the caption a person wrote before deciding that a medium without speech has nothing to caption", async () => {
            services.attachments.set(FakeServices.attachmentKey(FILE, "es"), { origin: "manual", language: "es", content: "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHola.\n", label: "Español", etag: "\"manual\"" });

            const uuid = await ordered([]);

            await deliver("transcription.transcription_completed", { request: { uuid: await transcriptionOf() }, transcript: { language: "es", segment_count: 0, sha256: SegmentFingerprint.of([]), part: { index: 0, count: 1 }, segments: [] } });
            await drainQueue(app);

            const captioning = await prisma.captioning.findUniqueOrThrow({ where: { uuid }, include: { tracks: true } });

            expect(captioning.status).toBe("COMPLETED");
            expect(captioning.tracks.map((track) => [track.language, track.status, track.key])).toEqual([["es", "KEPT", "es"]]);
        });
    });

    describe("what is left after it", () => {
        it("starts nothing when an order is delivered again after the retention removed its captioning", async () => {
            const uuid = await ordered();

            await app.get(CaptioningLedger).cancel(uuid);
            await prisma.captioning.update({ where: { uuid }, data: { finishedAt: new Date(Date.now() - 400 * 86_400_000) } });
            await app.get(RetentionRunner).run({ id: 1, details: { target: "captioning" } } as never);

            expect(await prisma.captioning.count()).toBe(0);
            expect(await prisma.captioningTombstone.count({ where: { uuid } })).toBe(1);

            await deliver("captioning.caption_file", { request: { uuid }, file: { uuid: FILE } });
            await deliver("captioning.cancel_captioning", { request: { uuid } });

            expect(await prisma.captioning.count()).toBe(0);

            const again = await app.inject({ method: "POST", url: "/v1/captionings", headers: { ...keys.writer!.header, "content-type": "application/json" }, payload: { request: { uuid }, file: { uuid: FILE } } });

            expect(again.statusCode).toBe(409);
        });

        it("leaves a cancellation that arrived before its captioning out of the lists", async () => {
            await app.get(CaptioningsService).cancelOrder(randomUUID());
            await ordered();

            const list = JSON.parse((await app.inject({ method: "GET", url: "/v1/captionings", headers: keys.writer!.header })).body) as Json;

            expect(list.data.map((one: Json) => one.file.uuid)).toEqual([FILE]);
            expect(list.pagination.total).toBe(1);
        });
    });
});
