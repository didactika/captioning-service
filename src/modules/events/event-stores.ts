import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import path from "node:path";
import { PrismaService } from "../../database/prisma.service";
import { BatchedMetricsSink } from "./batched-metrics-sink";
import { BatchedOutbox } from "./batched-outbox";
import type { ServiceEventStores } from "../../types/events/event-stores.types";

/**
 * Loads the connector, which ships as ES modules only.
 *
 * This service is compiled to CommonJS, and the connector's exports map offers
 * an `import` condition and no `require` one, so `require("@resilientmq/prisma-connector")`
 * is refused before Node ever looks at the module. Only the bare specifier is
 * gated that way: a path is not, and Node has been able to require an ES module
 * that has no top-level await since 20.19 — which is why the connector asks for
 * that version and why this service does too.
 *
 * Going through the package's own `package.json`, which the exports map does
 * publish, is what keeps this honest: the file is found wherever the package
 * is installed rather than by reaching into `node_modules` by hand.
 *
 * Replace all of this with a plain import the moment the connector publishes a
 * `require` condition.
 *
 * @returns The connector's exports.
 */
function loadConnector(): typeof import("@resilientmq/prisma-connector") {
    const root = path.dirname(require.resolve("@resilientmq/prisma-connector/package.json"));

    /* eslint-disable-next-line @typescript-eslint/no-require-imports -- the connector is loaded from its dist entry, which its exports map hides. */
    return require(path.join(root, "dist", "index.js")) as typeof import("@resilientmq/prisma-connector");
}

/**
 * The outbox, as the connector drives it.
 *
 * It is the connector's table, not this service's: it owns the atomic claim of
 * the rows to publish, the lease that survives a replica dying halfway and the
 * fencing token that stops the replica which came back from publishing twice.
 * What is owned here is the Prisma client it runs on and the namespace that keeps
 * this deployment's rows apart from anyone else's. An inbox comes back too and
 * nothing uses it: this service publishes and never consumes.
 */
@Injectable()
export class EventStores {
    private readonly logger = new Logger(EventStores.name);

    private stores: Promise<ServiceEventStores> | null = null;

    public constructor(
        private readonly config: ConfigService,
        private readonly prisma: PrismaService,
    ) {}

    /**
     * The stores of this process, built on first use.
     *
     * @returns The inbox store and, when metrics are on, the sink it writes
     *          through.
     */
    public load(): Promise<ServiceEventStores> {
        this.stores ??= this.build();

        return this.stores;
    }

    /**
     * Writes out the metrics still held in memory.
     *
     * They are buffered so that persisting one never sits inside a RabbitMQ
     * acknowledgement or a publisher confirm. A process that exits without
     * draining that buffer loses what is in it, so shutdown drains it — after
     * the consumer and the publisher have stopped, and before Prisma closes.
     *
     * @returns Resolves once the buffer is empty, or once it is clear it cannot
     *          be emptied.
     */
    public async flushMetrics(): Promise<void> {
        if (!this.stores) return;

        try {
            const { metricsSink } = await this.stores;

            await metricsSink?.flush();
        } catch (error) {
            this.logger.error("Could not flush buffered metrics", error);
        }
    }

    /**
     * Resolves the connector's delegates against the shared Prisma client,
     * with the outbox claimed and completed in batches (`BatchedOutbox`) and
     * the metric events written in batches (`BatchedMetricsSink`).
     *
     * @returns The stores, ready to hand to a consumer or a publisher.
     */
    private async build(): Promise<ServiceEventStores> {
        const { PrismaEventStoreFactory } = loadConnector();
        const runtime = this.config.get<string>("RUNTIME_NAME") ?? process.env.RUNTIME_NAME;
        const publisher = runtime === "publisher" || runtime === "subscriber";
        const enabled = publisher && this.config.get<boolean>("RESILIENTMQ_METRICS_ENABLED") === true;

        const namespace = this.config.getOrThrow<string>("EVENT_NAMESPACE");
        const { consumer, publisher: outbox } = new PrismaEventStoreFactory({ client: this.prisma, namespace, metrics: false }).createEventStores();
        const metricsSink = enabled ? new BatchedMetricsSink(this.prisma, namespace) : undefined;
        const sink = metricsSink ? { metricsSink } : {};

        return {
            ...sink,
            consumerOptions: { store: consumer, ...sink },
            publisherOptions: { store: BatchedOutbox.over(outbox, this.prisma, namespace), ...sink },
        };
    }
}
