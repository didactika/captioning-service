import { Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ResilientEventPublisher } from "@resilientmq/core";
import { EventStores } from "./event-stores";
import { OutboxSettlement } from "./outbox-settlement";
import ResilientMqLoggingAdapter from "./resilient-mq-logging.adapter";
import { UndeliveredOrders } from "./undelivered-orders";

/**
 * Sends the facts of the outbox to the broker, in batches, with the delivery
 * guarantees of the messaging library: claim with a lease, retries with backoff
 * and a fencing token so that two replicas never publish the same row twice.
 * A fact nobody listens to is settled as published; see {@link OutboxSettlement}.
 */
@Injectable()
export class EventPublisherService implements OnApplicationShutdown {
    private readonly logger = new Logger(EventPublisherService.name);

    private publisher?: ResilientEventPublisher;

    public constructor(
        private readonly config: ConfigService,
        private readonly stores: EventStores,
        private readonly undelivered: UndeliveredOrders,
    ) {}

    /**
     * Starts publishing.
     *
     * @returns Resolves once the publisher is running.
     */
    public async start(): Promise<void> {
        ResilientMqLoggingAdapter.configure();

        const stores = await this.stores.load();
        const url = new URL(this.config.getOrThrow<string>("RABBITMQ_URL"));

        this.publisher = new ResilientEventPublisher({
            connection: {
                protocol: url.protocol.replace(":", "") as "amqp" | "amqps",
                hostname: url.hostname,
                port: Number(url.port || (url.protocol === "amqps:" ? 5671 : 5672)),
                username: decodeURIComponent(url.username),
                password: decodeURIComponent(url.password),
                vhost: decodeURIComponent(url.pathname.replace(/^\//, "")) || "/",
            },
            exchange: { name: this.config.getOrThrow<string>("EVENT_EXCHANGE"), type: "topic" },
            ...stores.publisherOptions,
            store: OutboxSettlement.over(stores.publisherOptions.store, {
                namespace: this.config.getOrThrow<string>("EVENT_NAMESPACE"),
                orderRetryMs: this.config.getOrThrow<number>("OUTBOX_ORDER_RETRY_MS"),
                orderMaxAttempts: this.config.getOrThrow<number>("OUTBOX_ORDER_MAX_ATTEMPTS"),
                attemptsOf: async (messageId) => await this.undelivered.attemptsOf(messageId),
                giveUp: async (request) => await this.undelivered.giveUp(request),
            }),
            instantPublish: false,
            pendingEventsCheckIntervalMs: this.config.getOrThrow<number>("PUBLISH_INTERVAL_MS"),
            pendingEventsBatchSize: this.config.getOrThrow<number>("PUBLISH_BATCH_SIZE"),
            shutdownTimeoutMs: 15_000,
        });

        this.logger.log(`Publishing to ${url.hostname} on the exchange ${this.config.getOrThrow<string>("EVENT_EXCHANGE")}`);
    }

    /** Stops publishing, waits for what is in flight and flushes the metrics. */
    public async onApplicationShutdown(): Promise<void> {
        this.publisher?.stopPendingEventsCheck();
        await this.publisher?.disconnect();
        await this.stores.flushMetrics();
    }
}
