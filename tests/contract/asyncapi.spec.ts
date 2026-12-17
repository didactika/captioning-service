import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import { ProcessStatus, ProcessType } from "@prisma/client";
import type { EventMessage } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { PrismaService } from "../../src/database/prisma.service";
import * as Schemas from "../../src/modules/captionings/captioning.schemas";
import { CaptioningLedger } from "../../src/modules/captionings/captioning-ledger";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { EventOutbox } from "../../src/modules/events/event-outbox";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import { ServiceWorker } from "../../src/modules/worker/service.worker";
import { FileManagerOrders } from "../../src/modules/work/file-manager-orders";
import { Dispatcher } from "../../src/modules/work/dispatcher";
import { runTransaction } from "../../src/database/transaction-context";
import { FakeServices } from "../support/fake-services";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, resetDatabase } from "../support/test-application";
import type { Json } from "../support/types/common.types";

describe("the AsyncAPI contract", () => {
    const document = parse(readFileSync(path.join(process.cwd(), "docs", "api", "asyncapi.yaml"), "utf8")) as Json;
    const components = document.components as Json;
    const messages = components.messages as Record<string, { name: string; payload: Json; examples?: { payload: Json }[] }>;
    const operations = document.operations as Record<string, { action: string; messages: { $ref: string }[] }>;
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    const services = new FakeServices();
    let app: NestFastifyApplication;

    addFormats(ajv);
    ajv.addSchema({ $id: "contract", components });

    const rewrite = (node: unknown): unknown => {
        if (Array.isArray(node)) return node.map(rewrite);
        if (node === null || typeof node !== "object") return node;

        return Object.fromEntries(Object.entries(node as Json).map(([key, value]) => [key, key === "$ref" && typeof value === "string" ? `contract${value}` : rewrite(value)]));
    };
    const messageNamed = (name: string) => Object.values(messages).find((one) => one.name === name);
    const validatorOf = (name: string) => ajv.compile(rewrite(messageNamed(name)!.payload) as Json);
    const namesOf = (action: string): string[] => Object.values(operations).filter((operation) => operation.action === action).map((operation) => document.channels[operation.messages[0]!.$ref.split("/")[2]!].messages[operation.messages[0]!.$ref.split("/")[4]!].$ref.split("/").pop()).map((key: string) => messages[key]!.name);

    beforeAll(async () => {
        await services.start();
        app = await createTestApplication();
        await resetDatabase(app);
    });

    afterAll(async () => {
        await app.close();
        await services.stop();
    });

    it("validates its own examples", () => {
        for (const message of Object.values(messages)) {
            const validate = validatorOf(message.name);

            for (const example of message.examples ?? []) expect(validate(example.payload), `${message.name}: ${JSON.stringify(validate.errors)}`).toBe(true);
        }
    });

    it("reads every example of the messages it receives", () => {
        const schemas: Record<string, { safeParse(value: unknown): { success: boolean } }> = {
            caption_file: Schemas.CaptionFileOrderSchema,
            cancel_captioning: Schemas.CancelCaptioningOrderSchema,
            file_available: Schemas.FileAvailableSchema,
            file_deleted: Schemas.FileDeletedSchema,
            file_created: Schemas.FileCreatedSchema,
            file_imported: Schemas.FileImportedSchema,
            file_failed: Schemas.FileFailedSchema,
            file_expired: Schemas.FileExpiredSchema,
            language_detected: Schemas.LanguageDetectedSchema,
            media_requested: Schemas.MediaRequestedSchema,
            transcription_started: Schemas.WorkStartedSchema,
            translation_started: Schemas.WorkStartedSchema,
            transcription_completed: Schemas.TranscriptionCompletedSchema,
            transcription_failed: Schemas.TranscriptionFailedSchema,
            transcription_canceled: Schemas.WorkCanceledSchema,
            translation_completed: Schemas.TranslationCompletedSchema,
            translation_failed: Schemas.TranslationFailedSchema,
            translation_request_completed: Schemas.TranslationRequestCompletedSchema,
            translation_canceled: Schemas.WorkCanceledSchema,
            read_grant_issued: Schemas.ReadGrantIssuedSchema,
            read_grant_refused: Schemas.ReadGrantRefusedSchema,
            attachment_stored: Schemas.AttachmentStoredSchema,
            attachment_refused: Schemas.AttachmentRefusedSchema,
            attachment_read: Schemas.AttachmentReadSchema,
            attachment_read_refused: Schemas.AttachmentReadRefusedSchema,
        };

        expect(namesOf("receive").sort()).toEqual(Object.keys(schemas).sort());

        for (const name of namesOf("receive")) for (const example of messageNamed(name)!.examples ?? []) expect(schemas[name]!.safeParse(example.payload).success, name).toBe(true);
    });

    it("describes every message it sends, as it sends it", async () => {
        const file = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";
        const handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
        const deliver = async (type: string, payload: Json) => await handlers.find((one) => one.type === type)!.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
        const outbox = async (): Promise<{ name: string; payload: Json }[]> => (await app.get(PrismaService).resilientMqOutboxEvent.findMany({ orderBy: { createdAt: "asc" } })).map((row) => ({ name: (row.type ?? "").split(".").pop()!, payload: row.payloadJson as Json }));
        const segments = [{ start_ms: 0, end_ms: 900, text: "Hola." }];

        services.files.set(file, { uuid: file, media_type: "video/mp4", renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1 }] });
        await deliver("captioning.caption_file", { request: { uuid: randomUUID() }, file: { uuid: file }, target_languages: ["en", "it"] });
        await drainQueue(app);

        const transcription = (await outbox()).find((one) => one.name === "transcribe_media")!.payload.request.uuid;

        await deliver("transcription.transcription_completed", { request: { uuid: transcription }, transcript: { language: "es", segment_count: 1, sha256: SegmentFingerprint.of(segments), part: { index: 0, count: 1 }, segments } });
        await drainQueue(app);

        const translation = (await outbox()).find((one) => one.name === "translate_content")!.payload.request.uuid;
        const english = [{ start_ms: 0, end_ms: 900, text: "Hello." }];

        await deliver("translation.translation_completed", { request: { uuid: translation }, target: { language: "en", routes: [], item_count: 1, sha256: SegmentFingerprint.of(english), part: { index: 0, count: 1 }, content: { type: "segments", items: english } } });
        await deliver("translation.translation_failed", { request: { uuid: translation }, target_language: "it", failure: { reason_code: "pair_unsupported", message: "No route", retryable: false } });
        await drainQueue(app);

        const first = (await app.get(PrismaService).captioning.findFirstOrThrow({ where: { translationUuid: translation } })).uuid;

        expect(await app.get(CaptioningLedger).languageRetried(first, "it")).toMatchObject({ result: "retried" });
        await drainQueue(app);
        await app.get(CaptioningLedger).cancel(first);

        const other = randomUUID();

        await deliver("captioning.caption_file", { request: { uuid: other }, file: { uuid: file } });
        await drainQueue(app);
        await deliver("captioning.cancel_captioning", { request: { uuid: other } });

        const failing = randomUUID();

        await deliver("captioning.caption_file", { request: { uuid: failing }, file: { uuid: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d" } });
        await drainQueue(app);

        const reviewed = "5d6e7f80-9a1b-4c2d-8e3f-4a5b6c7d8e9f";
        const reviewedUuid = randomUUID();

        services.files.set(reviewed, { uuid: reviewed, media_type: "video/mp4", renditions: [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1 }] });
        await deliver("captioning.caption_file", { request: { uuid: reviewedUuid }, file: { uuid: reviewed }, target_languages: [] });
        await drainQueue(app);
        await deliver("transcription.transcription_completed", { request: { uuid: (await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid: reviewedUuid } })).transcriptionUuid }, transcript: { language: "es", segment_count: 1, sha256: SegmentFingerprint.of(segments), part: { index: 0, count: 1 }, segments, review: [{ start_ms: 1000, end_ms: 9000, reason: "repetition" }] } });
        await drainQueue(app);

        const translatingUuid = randomUUID();

        await app.get(PrismaService).captioning.create({ data: { uuid: translatingUuid, source: "api", owner: "x", fileUuid: file, targets: ["en"], status: "TRANSLATING", translationUuid: randomUUID(), history: [] } });
        await app.get(CaptioningsService).fromFileDeleted({ uuid: randomUUID(), fired_at: new Date().toISOString(), file: { uuid: file } });

        const job = await app.get(PrismaService).processQueue.create({ data: { type: ProcessType.RETENTION_CLEANUP, status: ProcessStatus.PROCESSING, lockedBy: (app.get(ServiceWorker) as unknown as { workerId: string }).workerId, details: { target: "captioning" } } });

        await (app.get(ServiceWorker) as unknown as { saveResult(process: unknown, update: unknown): Promise<void> }).saveResult(job, { id: job.id, status: ProcessStatus.FAILED, attempts: 6, details: job.details });

        await runTransaction(async () => {
            await app.get(FileManagerOrders).askGrant(other, file);
            await app.get(FileManagerOrders).askManualCaption(other, file, "es");
            await app.get(Dispatcher).provideMedia(randomUUID(), "https://files.example.org/v1/content/grant-token");
            await app.get(FileManagerOrders).storeCaption(other, file, { key: "es-auto", label: "Español (auto)", language: "es", content: "WEBVTT\n" });
            await app.get(EventOutbox).record(app.get(CaptioningLedger).revokeOrders({ uuid: other }, [randomUUID()]));
            await app.get(EventOutbox).record(app.get(CaptioningLedger).revokeOrders({ uuid: other }, [randomUUID(), randomUUID()]));
        });

        const sent = await outbox();
        const problems = sent.flatMap((message) => {
            const validate = validatorOf(message.name);

            return validate(message.payload) ? [] : [`${message.name}: ${JSON.stringify(validate.errors)}`];
        });
        const published = new Set(sent.map((message) => message.name));

        expect(problems).toEqual([]);
        expect(namesOf("send").filter((name) => !published.has(name))).toEqual([]);
        expect([...published].filter((name) => !namesOf("send").includes(name))).toEqual([]);
    });
});
