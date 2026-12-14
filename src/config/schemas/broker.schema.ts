import { z } from "zod";
import EnvironmentValues from "./environment-values";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * The message broker the publisher writes to.
 */
export const BrokerEnvironmentSchema: EnvironmentSection = {
    shape: {
        RABBITMQ_URL: z.string().regex(/^amqps?:\/\//, "must be an amqp:// or amqps:// address"),
        EVENT_EXCHANGE: EnvironmentValues.name("events"),
        PUBLISH_INTERVAL_MS: EnvironmentValues.integer(2000, 100),
        PUBLISH_BATCH_SIZE: EnvironmentValues.integer(100, 1, 10_000),
        OUTBOX_ORDER_RETRY_MS: EnvironmentValues.integer(60_000, 1000),
        RESILIENTMQ_METRICS_ENABLED: EnvironmentValues.flag(true),
    },
};
