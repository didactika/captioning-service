import type { DistributedPublisherEventStore } from "@resilientmq/core";
import type { PrismaConsumerEventStore } from "@resilientmq/prisma-connector";
import type { BatchedMetricsSink } from "../../modules/events/batched-metrics-sink";

/** The stores of the bus of one process: the inbox of the connector, its outbox with batched claims and completions, and the metrics sink when metrics are on. */
export interface ServiceEventStores {
    /** Where the metric events of the messaging library are written, when metrics are on. */
    metricsSink?: BatchedMetricsSink;
    /** What the consumer of the library is given: the inbox and the metrics sink. */
    consumerOptions: { store: PrismaConsumerEventStore; metricsSink?: BatchedMetricsSink };
    /** What the publisher of the library is given: the outbox and the metrics sink. */
    publisherOptions: { store: DistributedPublisherEventStore; metricsSink?: BatchedMetricsSink };
}
