import { Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { IgnoredEventError, ResilientConsumer, type EventMessage, type EventProcessConfig } from "@resilientmq/core";
import { EventStores } from "../events/event-stores";
import { MessageGuard } from "../events/security/message-guard";
import { StorableInbox } from "../events/storable-inbox";
import StorableText from "../../shared/utils/storable-text.utils";
import ResilientMqLoggingAdapter from "../events/resilient-mq-logging.adapter";
import {
    AttachmentReadRefusedSchema,
    AttachmentReadSchema,
    AttachmentRefusedSchema,
    AttachmentStoredSchema,
    CancelCaptioningOrderSchema,
    CaptionFileOrderSchema,
    FileAvailableSchema,
    FileCreatedSchema,
    FileDeletedSchema,
    FileExpiredSchema,
    FileFailedSchema,
    FileImportedSchema,
    LanguageDetectedSchema,
    MediaRequestedSchema,
    WorkCanceledSchema,
    WorkStartedSchema,
    ReadGrantIssuedSchema,
    ReadGrantRefusedSchema,
    TranscriptionCompletedSchema,
    TranscriptionFailedSchema,
    TranslationCompletedSchema,
    TranslationFailedSchema,
    TranslationRequestCompletedSchema,
} from "../captionings/captioning.schemas";
import { CaptioningsService } from "../captionings/captionings.service";
import { InboundService } from "../captionings/inbound.service";
import type { z } from "zod";

/**
 * Reads, from `ORDER_QUEUE`, the orders of the service (`caption_file`,
 * `cancel_captioning`) and the events it works with: the life of a file in
 * the file manager (`file_created`, `file_imported`, `file_available`,
 * `file_failed`, `file_expired`, `file_deleted`; and, with
 * `FILE_MANAGER_TRANSPORT=bus`, its answers to the orders of this service),
 * and the events of transcription and
 * translation (`transcription_canceled` and `translation_canceled` included), each bound to
 * `EVENT_EXCHANGE` with its exact routing key.
 * Each message is validated against its schema and applied through the inbox,
 * so a repeated delivery does nothing twice; nothing here calls the network.
 * A message that does not validate, or that holds a NUL character or broken
 * UTF-16 anywhere, is acknowledged and logged, never retried; the inbox
 * records such a message with those characters replaced, so that recording it
 * never fails ({@link StorableInbox}).
 * A message whose storage fails goes to `ORDER_RETRY_QUEUE` and, after
 * `ORDER_MAX_ATTEMPTS`, to `ORDER_DEAD_LETTER_QUEUE`; unset, they are
 * `<ORDER_QUEUE>.retry` and `<ORDER_QUEUE>.dead`.
 */
@Injectable()
export class OrderSubscriberService implements OnApplicationShutdown {
    private readonly logger = new Logger(OrderSubscriberService.name);

    private consumer: ResilientConsumer | null = null;

    public constructor(
        private readonly config: ConfigService,
        private readonly stores: EventStores,
        private readonly guard: MessageGuard,
        private readonly captionings: CaptioningsService,
        private readonly inbound: InboundService,
    ) {}

    /**
     * Starts consuming.
     */
    public async start(): Promise<void> {
        if (this.consumer) return;

        ResilientMqLoggingAdapter.configure();

        const stores = await this.stores.load();
        const url = new URL(this.config.getOrThrow<string>("RABBITMQ_URL"));
        const namespace = this.config.getOrThrow<string>("EVENT_NAMESPACE");
        const exchange = this.config.getOrThrow<string>("EVENT_EXCHANGE");
        const queue = this.config.getOrThrow<string>("ORDER_QUEUE");
        const consumer = new ResilientConsumer({
            connection: {
                protocol: url.protocol.replace(":", "") as "amqp" | "amqps",
                hostname: url.hostname,
                port: Number(url.port || (url.protocol === "amqps:" ? 5671 : 5672)),
                username: decodeURIComponent(url.username),
                password: decodeURIComponent(url.password),
                vhost: decodeURIComponent(url.pathname.replace(/^\//, "")) || "/",
            },
            consumeQueue: {
                queue,
                options: { durable: true, autoDelete: false },
                exchanges: this.handlers(namespace).map((handler) => ({ name: exchange, type: "topic" as const, routingKey: handler.type, options: { durable: true } })),
            },
            retryQueue: {
                queue: this.config.get<string>("ORDER_RETRY_QUEUE") ?? `${queue}.retry`,
                options: { durable: true },
                ttlMs: this.config.getOrThrow<number>("ORDER_RETRY_DELAY_MS"),
                maxAttempts: this.config.getOrThrow<number>("ORDER_MAX_ATTEMPTS"),
            },
            deadLetterQueue: { queue: this.config.get<string>("ORDER_DEAD_LETTER_QUEUE") ?? `${queue}.dead`, options: { durable: true } },
            prefetch: this.config.getOrThrow<number>("ORDER_PREFETCH"),
            processingTimeoutMs: 60_000,
            shutdownTimeoutMs: 15_000,
            ignoreUnknownEvents: true,
            middleware: [this.guard.middleware({ [`${this.config.getOrThrow<string>("FILE_MANAGER_EVENT_NAMESPACE")}.read_grant_issued`]: ["grant.url"] })],
            ...stores.consumerOptions,
            store: new StorableInbox(stores.consumerOptions.store),
            eventsToProcess: this.handlers(namespace),
        });

        await consumer.start();

        this.consumer = consumer;
        this.logger.log(`Taking orders and events from ${queue} on the exchange ${exchange}`);
    }

    /**
     * Stops consuming, letting the orders in progress finish.
     */
    public async onApplicationShutdown(): Promise<void> {
        const consumer = this.consumer;

        this.consumer = null;

        if (consumer) await consumer.stop();

        await this.stores.flushMetrics();
    }

    /**
     * The handler of each message the subscriber takes.
     *
     * @param namespace - The namespace of the orders of the service.
     * @returns One handler per message type.
     */
    public handlers(namespace: string): EventProcessConfig[] {
        const files = this.config.getOrThrow<string>("FILE_MANAGER_EVENT_NAMESPACE");
        const transcription = this.config.getOrThrow<string>("TRANSCRIPTION_EVENT_NAMESPACE");
        const translation = this.config.getOrThrow<string>("TRANSLATION_EVENT_NAMESPACE");
        const on = <T extends z.ZodType>(type: string, schema: T, apply: (message: z.infer<T>) => Promise<unknown>): EventProcessConfig => ({
            type,
            handler: async (event: EventMessage) => {
                await apply(this.parse(schema, event));
            },
        });

        const answers = this.config.getOrThrow<string>("FILE_MANAGER_TRANSPORT") === "bus"
            ? [
                on(`${files}.read_grant_issued`, ReadGrantIssuedSchema, async (event) => event.requester === namespace && event.request.reference && await this.inbound.grantIssued(event.request.reference, { uuid: event.grant.uuid, url: event.grant.url, rendition: event.grant.rendition })),
                on(`${files}.read_grant_refused`, ReadGrantRefusedSchema, async (event) => event.requester === namespace && event.request.reference && await this.inbound.grantRefused(event.request.reference, event.failure)),
                on(`${files}.attachment_read`, AttachmentReadSchema, async (event) => event.requester === namespace && event.request.reference && await this.inbound.manualCaptionAnswered(event.request.reference, { key: event.attachment.key, language: event.attachment.language ?? "", content: event.content })),
                on(`${files}.attachment_read_refused`, AttachmentReadRefusedSchema, async (event) => event.requester === namespace && event.request.reference && await this.inbound.manualCaptionAnswered(event.request.reference, null, event.failure.reason_code)),
                on(`${files}.attachment_stored`, AttachmentStoredSchema, async (event) => await this.inbound.captionStored(event.requester, event.request?.reference, event.attachment.key, false)),
                on(`${files}.attachment_refused`, AttachmentRefusedSchema, async (event) => event.failure.reason_code === "manual_exists"
                    ? await this.inbound.captionStored(event.requester, event.request.reference, event.attachment.key, true)
                    : await this.inbound.captionRefused(event.requester, event.request.reference, event.failure)),
            ]
            : [];

        return [
            ...answers,
            on(`${namespace}.caption_file`, CaptionFileOrderSchema, async (order) => await this.captionings.submitOrder(order)),
            on(`${namespace}.cancel_captioning`, CancelCaptioningOrderSchema, async (order) => await this.captionings.cancelOrder(order.request.uuid)),
            on(`${files}.file_available`, FileAvailableSchema, async (event) => await this.captionings.fromFileAvailable(event)),
            on(`${files}.file_created`, FileCreatedSchema, async (event) => { await this.captionings.fromFileNoted(event); }),
            on(`${files}.file_imported`, FileImportedSchema, async (event) => { await this.captionings.fromFileNoted(event); }),
            on(`${files}.file_failed`, FileFailedSchema, async (event) => await this.captionings.fromFileEnded("failed", event)),
            on(`${files}.file_expired`, FileExpiredSchema, async (event) => await this.captionings.fromFileEnded("expired", event)),
            on(`${files}.file_deleted`, FileDeletedSchema, async (event) => await this.captionings.fromFileDeleted(event)),
            on(`${transcription}.transcription_completed`, TranscriptionCompletedSchema, async (event) => await this.inbound.transcriptionPart(event.request.uuid, {
                index: event.transcript.part.index,
                count: event.transcript.part.count,
                language: event.transcript.language,
                sha256: event.transcript.sha256,
                segments: event.transcript.segments,
                model: event.metrics?.model ?? null,
                reviewRanges: event.transcript.review,
            })),
            on(`${transcription}.transcription_failed`, TranscriptionFailedSchema, async (event) => await this.inbound.transcriptionFailed(event.request.uuid, event.failure)),
            on(`${transcription}.media_requested`, MediaRequestedSchema, async (event) => { await this.inbound.mediaRequested(event.request.uuid); }),
            on(`${transcription}.transcription_started`, WorkStartedSchema, async (event) => await this.inbound.transcriptionStarted(event.request.uuid)),
            on(`${transcription}.transcription_canceled`, WorkCanceledSchema, async (event) => await this.inbound.transcriptionCanceled(event.request.uuid)),
            on(`${transcription}.language_detected`, LanguageDetectedSchema, async (event) => await this.inbound.languageDetected(event.request.uuid, event.language, new Date(event.fired_at))),
            on(`${translation}.translation_started`, WorkStartedSchema, async (event) => await this.inbound.translationStarted(event.request.uuid)),
            on(`${translation}.translation_completed`, TranslationCompletedSchema, async (event) => await this.inbound.translationPart(event.request.uuid, event.target.language, {
                index: event.target.part.index,
                count: event.target.part.count,
                language: event.target.language,
                sha256: event.target.sha256,
                segments: event.target.content.items,
                model: event.target.routes[0]?.model ?? null,
                reviewItems: event.target.review,
            })),
            on(`${translation}.translation_failed`, TranslationFailedSchema, async (event) => await this.inbound.translationFailed(event.request.uuid, event.target_language ?? null, event.failure)),
            on(`${translation}.translation_request_completed`, TranslationRequestCompletedSchema, async (event) => await this.inbound.translationEnded(event.request.uuid, event.targets, event.status === "failed" ? event.failure ?? null : null)),
            on(`${translation}.translation_canceled`, WorkCanceledSchema, async (event) => await this.inbound.translationCanceled(event.request.uuid)),
        ];
    }

    private parse<T extends z.ZodType>(schema: T, event: EventMessage): z.infer<T> {
        if (!StorableText.within(event.payload)) {
            this.logger.warn(`Ignored the order ${event.type ?? "(no type)"} ${event.messageId}: it holds a NUL character or broken UTF-16`);

            throw new IgnoredEventError("The order holds a NUL character or broken UTF-16, which cannot be stored");
        }

        const parsed = schema.safeParse(event.payload);

        if (parsed.success) return parsed.data;

        const problem = parsed.error.issues.slice(0, 3).map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");

        this.logger.warn(`Ignored the order ${event.type ?? "(no type)"} ${event.messageId}: ${problem}`);

        throw new IgnoredEventError(`The order does not follow its schema: ${problem}`);
    }
}
