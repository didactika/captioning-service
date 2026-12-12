import { z } from "zod";
import EnvironmentValues from "./environment-values";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * The namespaces of the services the captioning works with: the routing keys
 * of the orders it sends them and of the events it takes from them.
 */
export const NamespacesEnvironmentSchema: EnvironmentSection = {
    shape: {
        FILE_MANAGER_EVENT_NAMESPACE: EnvironmentValues.name("file-manager"),
        TRANSCRIPTION_EVENT_NAMESPACE: EnvironmentValues.name("transcription"),
        TRANSLATION_EVENT_NAMESPACE: EnvironmentValues.name("translation"),
    },
};

/**
 * How the captioning reaches the other services. The file manager is always
 * reached through its API, for read grants and attachments. Transcription and
 * translation are asked by orders on the bus (`bus`), through their API
 * (`api`), or by orders with their API as a fallback when no event arrives in
 * `POLL_FALLBACK_MS` (`both`). Keys are read from their `*_KEY_FILE` when it is
 * set, otherwise from `*_KEY`.
 */
export const DependenciesEnvironmentSchema: EnvironmentSection = {
    shape: {
        SERVICES_TRANSPORT: z.enum(["bus", "api", "both"]).default("bus"),
        FILE_MANAGER_URL: z.url({ protocol: /^https?$/ }),
        FILE_MANAGER_KEY: z.string().optional(),
        FILE_MANAGER_KEY_FILE: z.string().optional(),
        TRANSCRIPTION_URL: z.url({ protocol: /^https?$/ }).optional(),
        TRANSCRIPTION_KEY: z.string().optional(),
        TRANSCRIPTION_KEY_FILE: z.string().optional(),
        TRANSLATION_URL: z.url({ protocol: /^https?$/ }).optional(),
        TRANSLATION_KEY: z.string().optional(),
        TRANSLATION_KEY_FILE: z.string().optional(),
        SERVICE_TIMEOUT_MS: EnvironmentValues.integer(60_000, 1000),
        POLL_INTERVAL_MS: EnvironmentValues.integer(15_000, 100),
        POLL_FALLBACK_MS: EnvironmentValues.integer(600_000, 1000),
        MEDIA_GRANT_SECONDS: EnvironmentValues.integer(21_600, 60, 7 * 86_400),
        TRANSCRIPTION_MAX_IN_FLIGHT: EnvironmentValues.integer(8, 1, 10_000),
        TRANSLATION_MAX_IN_FLIGHT: EnvironmentValues.integer(8, 1, 10_000),
    },
};
