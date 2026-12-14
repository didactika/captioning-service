import EnvironmentValues from "./environment-values";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * The queue the subscriber reads orders from, and how it retries an order that
 * could not be stored.
 */
export const SubscriberEnvironmentSchema: EnvironmentSection = {
    shape: {
        ORDER_QUEUE: EnvironmentValues.name("captioning.inbox"),
        ORDER_RETRY_QUEUE: EnvironmentValues.optionalName(),
        ORDER_DEAD_LETTER_QUEUE: EnvironmentValues.optionalName(),
        ORDER_PREFETCH: EnvironmentValues.integer(16, 1, 1000),
        ORDER_MAX_ATTEMPTS: EnvironmentValues.integer(5, 1, 100),
        ORDER_RETRY_DELAY_MS: EnvironmentValues.integer(10_000, 100),
    },
};
