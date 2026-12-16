import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ConfigService } from "@nestjs/config";
import type { EventMessage, EventProcessConfig } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../../src/database/prisma.service";
import { CaptioningsService } from "../../src/modules/captionings/captionings.service";
import { InboundService } from "../../src/modules/captionings/inbound.service";
import { OrderSubscriberService } from "../../src/modules/orders/order-subscriber.service";
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import type { Json } from "./types/common.types";
import type { FakeSegment } from "./types/fake-services.types";

/** The file the messages speak of. */
export const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

/** One rendition with audio. */
export const AUDIO = [{ key: "audio", kind: "audio", has_audio: true, has_video: false, size_bytes: 1000 }];

/**
 * The bus of one application: delivers messages to its handlers as the
 * subscriber does, and reads what it wrote to the outbox.
 */
export class TestBus {
    public handlers: EventProcessConfig[] = [];

    /**
     * @param app - The application, read when it is needed.
     */
    public constructor(private readonly app: () => NestFastifyApplication) {}

    /** Builds the handlers of the subscriber of the application. */
    public connect(): void {
        this.handlers = new OrderSubscriberService(this.app().get(ConfigService), null as never, null as never, this.app().get(CaptioningsService), this.app().get(InboundService)).handlers("captioning");
    }

    /**
     * Delivers a message, with a new envelope.
     *
     * @param type - Its type.
     * @param payload - Its body.
     */
    public async deliver(type: string, payload: Json): Promise<void> {
        const handler = this.handlers.find((one) => one.type === type);

        if (!handler) throw new Error(`no handler for ${type}`);

        await handler.handler({ messageId: randomUUID(), type, payload: { uuid: randomUUID(), fired_at: new Date().toISOString(), ...payload } } as EventMessage, {} as never);
    }

    /**
     * The messages of a name in the outbox, oldest first.
     *
     * @param name - The name, without the namespace.
     * @returns The messages.
     */
    public async orders(name: string): Promise<Json[]> {
        return (await this.app().get(PrismaService).resilientMqOutboxEvent.findMany({ where: { type: { endsWith: `.${name}` } }, orderBy: { createdAt: "asc" } })).map((row) => ({ type: row.type, payload: row.payloadJson as Json }));
    }

    /**
     * Delivers `file_available` of a file with an audio rendition.
     *
     * @param file - The file.
     * @param name - Its name.
     */
    public async fileAvailable(file = FILE, name = "Lesson 01"): Promise<void> {
        await this.deliver("file-manager.file_available", { file: { uuid: file, library: { provider: "local", external_id: "media" }, name, media_type: "video/mp4" }, renditions: AUDIO, attachments: [] });
    }

    /**
     * Delivers the whole transcription of the first `transcribe_media` sent.
     *
     * @param segments - The segments.
     */
    public async transcribed(segments: FakeSegment[]): Promise<void> {
        const [order] = await this.orders("transcribe_media");

        await this.deliver("transcription.transcription_completed", { request: { uuid: order!.payload.request.uuid }, transcript: { language: "es", segment_count: segments.length, sha256: SegmentFingerprint.of(segments), part: { index: 0, count: 1 }, segments }, metrics: { model: "primary" } });
    }
}
