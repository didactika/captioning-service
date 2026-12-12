import EnvironmentValues from "./environment-values";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * The facts the service publishes: whether it publishes at all, the namespace
 * of their routing keys and the largest message it writes.
 */
export const EventsEnvironmentSchema: EnvironmentSection = {
    shape: {
        EVENTS_ENABLED: EnvironmentValues.flag(true),
        EVENT_NAMESPACE: EnvironmentValues.name("captioning"),
        EVENT_MAX_BYTES: EnvironmentValues.integer(1024 * 1024, 4096),
    },
};
