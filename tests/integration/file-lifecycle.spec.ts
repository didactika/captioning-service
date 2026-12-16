import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import { ProcessType } from "@prisma/client";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import { RetentionRunner } from "../../src/modules/worker/runners/retention.runner";
import { drainQueue } from "../support/queue-drain";
import { createTestApplication, outboxEvents, resetDatabase } from "../support/test-application";
import type { Json } from "../support/types/common.types";

const FILE = "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const LIBRARY = { provider: "local", external_id: "media" };
const SHEET = { uuid: FILE, library: LIBRARY, name: "Lesson 01", media_type: "video/mp4", metadata: {} };
const AUDIO = [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }];

/** An instant some seconds from a fixed origin, so that the order of the events is the test's. */
function at(seconds: number): string {
    return new Date(Date.UTC(2026, 11, 11, 9, 0, seconds)).toISOString();
}

/** A minute before the tests started, to the second. */
const RECENT = Math.floor(Date.now() / 1000) * 1000 - 60_000;

/** An instant some seconds after {@link RECENT}, for the marks of deletions, which expire a day after the deletion. */
function recently(seconds: number): string {
    return new Date(RECENT + seconds * 1000).toISOString();
}

describe("the life of a file in the file manager, by the bus", () => {
    let app: NestFastifyApplication;
    let handlers: EventProcessConfig[];

    const deliver = async (type: string, payload: Json): Promise<void> => {
        const handler = handlers.find((one) => one.type === type);

        if (!handler) throw new Error(`no handler for ${type}`);

        await handler.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
    };

    const order = async (): Promise<string> => {
        const uuid = randomUUID();

        await deliver("captioning.caption_file", { request: { uuid, priority: "normal" }, file: { uuid: FILE } });

        return uuid;
    };

    const dueNow = async (): Promise<void> => {
        await app.get(PrismaService).$executeRawUnsafe(`UPDATE "operations"."process_queue" SET "available_at" = now() - interval '1 second' WHERE "status" = 'PENDING'`);
    };

    beforeAll(async () => {
        process.env.FILE_MANAGER_TRANSPORT = "bus";
        process.env.DEFAULT_TARGET_LANGUAGES = "";
        app = await createTestApplication();
        handlers = new OrderSubscriberService(app.get(ConfigService), null as never, null as never, app.get(CaptioningsService), app.get(InboundService)).handlers("captioning");
    });

    afterAll(async () => {
        await app.close();
        process.env.FILE_MANAGER_TRANSPORT = "api";
        process.env.DEFAULT_TARGET_LANGUAGES = "en,fr";
    });

    beforeEach(async () => {
        await resetDatabase(app);
    });

    it("waits for a file whose content has not arrived, and starts once it is available", async () => {
        await deliver("file-manager.file_created", { fired_at: at(0), file: { ...SHEET, size_bytes: null } });

        const uuid = await order();
        const [waiting] = await drainQueue(app);

        expect(waiting).toMatchObject({ type: ProcessType.CAPTIONING_START, result: "notYet", reason: "the file is pending_upload", retryAfterMs: 30_000 });
        expect(await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "WAITING", waitingOn: "file_manager.file" });
        expect((await outboxEvents(app)).map((event) => event.name)).not.toContain("issue_read_grant");

        await deliver("file-manager.file_available", { fired_at: at(30), file: SHEET, renditions: AUDIO, attachments: [] });
        await dueNow();
        await drainQueue(app);

        expect(await app.get(PrismaService).mirrorFile.findUniqueOrThrow({ where: { externalId: FILE } })).toMatchObject({ status: "available" });
        expect((await outboxEvents(app)).map((event) => event.name)).toContain("issue_read_grant");
        expect(await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid } })).toMatchObject({ status: "WAITING", waitingOn: "file_manager.read_grant" });
    });

    it("fails the captionings of a file that fails or expires, and never starts one for it", async () => {
        const running = await order();

        await drainQueue(app);
        await app.get(PrismaService).$executeRawUnsafe(`UPDATE "captioning"."captioning" SET "status" = 'TRANSCRIBING', "transcription_uuid" = '${randomUUID()}' WHERE "uuid" = '${running}'`);
        await deliver("file-manager.file_failed", { fired_at: at(10), file: SHEET, failure: { reason_code: "provider_processing_failed", message: "The provider could not prepare the content." } });

        const failed = await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid: running } });

        expect(failed).toMatchObject({ status: "FAILED", failure: { stage: "file_manager", reason_code: "file_manager_file_failed", retryable: false } });
        expect((failed.failure as { message: string }).message).toContain("provider_processing_failed");
        expect((await outboxEvents(app)).map((event) => event.name)).toEqual(expect.arrayContaining(["captioning_failed", "cancel_transcription"]));

        const late = await order();
        const outcomes = await drainQueue(app);

        expect(outcomes.find((one) => one.type === ProcessType.CAPTIONING_START)).toMatchObject({ result: "skipped", reason: "the file is failed" });
        expect(await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid: late } })).toMatchObject({ status: "FAILED", failure: { reason_code: "file_manager_file_failed" } });

        const other = "7b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e";

        await deliver("file-manager.file_expired", { fired_at: at(20), file: { uuid: other, library: LIBRARY }, expired_at: at(19) });

        const expired = randomUUID();

        await deliver("captioning.caption_file", { request: { uuid: expired, priority: "normal" }, file: { uuid: other } });
        await drainQueue(app);

        expect(await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid: expired } })).toMatchObject({ status: "FAILED", failure: { stage: "file_manager", reason_code: "file_manager_file_expired", retryable: false } });
        expect((await outboxEvents(app)).filter((event) => event.name === "transcribe_media")).toHaveLength(0);
    });

    it("takes the events of a file in any order: an older one changes nothing", async () => {
        await deliver("file-manager.file_available", { fired_at: at(30), file: SHEET, renditions: AUDIO, attachments: [] });

        const captioning = await app.get(PrismaService).captioning.findFirstOrThrow({ where: { fileUuid: FILE } });

        await deliver("file-manager.file_failed", { fired_at: at(10), file: SHEET, failure: { reason_code: "upload_rejected", message: "Refused." } });
        await deliver("file-manager.file_created", { fired_at: at(0), file: SHEET });

        expect(await app.get(PrismaService).mirrorFile.findUniqueOrThrow({ where: { externalId: FILE } })).toMatchObject({ status: "available" });
        expect((await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid: captioning.uuid } })).status).toBe("WAITING");

        await resetDatabase(app);
        await deliver("file-manager.file_failed", { fired_at: at(10), file: SHEET, failure: { reason_code: "upload_rejected", message: "Refused." } });
        await deliver("file-manager.file_available", { fired_at: at(5), file: SHEET, renditions: AUDIO, attachments: [] });

        expect(await app.get(PrismaService).mirrorFile.findUniqueOrThrow({ where: { externalId: FILE } })).toMatchObject({ status: "failed", failureReason: "upload_rejected" });
        expect(await app.get(PrismaService).captioning.count()).toBe(0);

        await deliver("file-manager.file_deleted", { fired_at: at(1), file: { uuid: FILE, library: LIBRARY } });

        expect((await app.get(PrismaService).mirrorFile.findUniqueOrThrow({ where: { externalId: FILE } })).status).toBe("failed");
    });

    it("never captions on its own a file a synchronisation imported, and waits for one imported while its provider prepares it", async () => {
        await deliver("file-manager.file_imported", { fired_at: at(0), file: { ...SHEET, status: "processing" }, renditions: [], attachments: [] });

        expect(await app.get(PrismaService).captioning.count()).toBe(0);

        await order();

        expect((await drainQueue(app))[0]).toMatchObject({ result: "notYet", reason: "the file is processing" });
    });

    it("tells why the file manager refused the grant of a file that is not available", async () => {
        const uuid = await order();

        await drainQueue(app);
        await deliver("file-manager.file_expired", { fired_at: at(0), file: { uuid: FILE, library: LIBRARY }, expired_at: at(0) });

        expect((await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid } })).failure).toMatchObject({ reason_code: "file_manager_file_expired" });

        const second = await order();

        await app.get(PrismaService).$executeRawUnsafe(`UPDATE "mirror_file_manager"."file" SET "status" = 'available' WHERE "external_id" = '${FILE}'`);
        await drainQueue(app);
        await app.get(PrismaService).$executeRawUnsafe(`UPDATE "mirror_file_manager"."file" SET "status" = 'failed', "failure_reason" = 'provider_processing_failed' WHERE "external_id" = '${FILE}'`);
        await deliver("file-manager.read_grant_refused", { request: { uuid: randomUUID(), reference: second }, requester: "captioning", file: { uuid: FILE }, failure: { reason_code: "file_not_available", message: "The file is failed; its content will not be available.", retryable: false } });

        expect((await app.get(PrismaService).captioning.findUniqueOrThrow({ where: { uuid: second } })).failure).toMatchObject({ reason_code: "file_manager_file_failed", retryable: false });
    });
    it("removes a deleted file from the mirror, keeps the mark of its deletion until it expires, and lets no older event write it back", async () => {
        const prisma = app.get(PrismaService);

        await deliver("file-manager.file_available", { fired_at: recently(30), file: SHEET, renditions: AUDIO, attachments: [] });
        await deliver("file-manager.file_deleted", { uuid: "2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f", fired_at: recently(40), file: { uuid: FILE, library: LIBRARY } });

        expect(await prisma.mirrorFile.count()).toBe(0);
        expect(await prisma.deletedRecord.findMany()).toEqual([expect.objectContaining({ modelName: "mirror_file_manager.file", campusUuid: "file-manager", externalId: FILE, deletedAt: new Date(recently(40)), eventUuid: "2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f" })]);

        await deliver("file-manager.file_created", { fired_at: recently(0), file: SHEET });
        await deliver("file-manager.file_failed", { fired_at: recently(39), file: SHEET, failure: { reason_code: "upload_rejected", message: "Refused." } });

        expect(await prisma.mirrorFile.count()).toBe(0);

        const late = await order();

        await drainQueue(app);

        expect(await prisma.captioning.findUniqueOrThrow({ where: { uuid: late } })).toMatchObject({ status: "FAILED", failure: { reason_code: "file_manager_file_deleted" } });

        await prisma.$executeRawUnsafe(`UPDATE "operations"."deleted_record" SET "expires_at" = now() - interval '1 second'`);
        await app.get(RetentionRunner).run({ id: 1, details: { target: "deleted_record" } } as never);

        expect(await prisma.deletedRecord.count()).toBe(0);
    });

    it("writes a file again when a newer event than its deletion creates it, and forgets the mark then", async () => {
        const prisma = app.get(PrismaService);

        await deliver("file-manager.file_deleted", { fired_at: recently(10), file: { uuid: FILE, library: LIBRARY } });

        expect(await prisma.deletedRecord.count()).toBe(1);

        await deliver("file-manager.file_created", { fired_at: recently(20), file: SHEET });

        expect(await prisma.mirrorFile.findUniqueOrThrow({ where: { externalId: FILE } })).toMatchObject({ status: "pending_upload", lastEventFiredAt: new Date(recently(20)) });
        expect(await prisma.deletedRecord.count()).toBe(0);
    });

    it("sets aside a file_imported whose status the contract of the file manager does not list", async () => {
        await expect(deliver("file-manager.file_imported", { fired_at: at(0), file: { ...SHEET, status: "expired" }, renditions: [], attachments: [] })).rejects.toThrow(/does not follow its schema/);

        expect(await app.get(PrismaService).mirrorFile.count()).toBe(0);
    });

    it("asks the file manager for the audio, never for the rendition a former grant read", async () => {
        await deliver("file-manager.file_available", { fired_at: at(30), file: SHEET, renditions: AUDIO, attachments: [] });

        const prisma = app.get(PrismaService);

        await prisma.$executeRawUnsafe(`UPDATE "captioning"."captioning" SET "rendition" = 'play_240p' WHERE "file_uuid" = '${FILE}'`);
        await drainQueue(app);

        const asked = (await outboxEvents(app)).filter((event) => event.name === "issue_read_grant");

        expect(asked.length).toBeGreaterThan(0);
        expect(asked.map((event) => event.payload.rendition)).toEqual(asked.map(() => "audio"));
    });
});
