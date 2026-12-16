import { z } from "zod";
import EnvironmentValues from "./environment-values";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * The namespaces of the services the captioning works with: the routing keys
 * of the orders it sends them and of the events it takes from them. The file
 * manager is asked for read grants and to store captions by orders on the bus
 * (`FILE_MANAGER_TRANSPORT=bus`) or through its API (`api`). By the bus, the
 * read grants of a captioning that ended are revoked with the order
 * `revoke_read_grant` only when `FILE_MANAGER_REVOKES_BY_BUS` is on, which
 * waits for a file manager that takes that order: one that does not would
 * set it aside as unknown. Off, they are revoked through the API of the file
 * manager when `FILE_MANAGER_URL` is set, and otherwise left to expire.
 */
export const NamespacesEnvironmentSchema: EnvironmentSection = {
    shape: {
        SERVICES_TRANSPORT: z.enum(["bus", "api", "both"]).default("bus"),
        FILE_MANAGER_TRANSPORT: z.enum(["bus", "api"]).default("bus"),
        FILE_MANAGER_REVOKES_BY_BUS: EnvironmentValues.flag(false),
        FILE_MANAGER_EVENT_NAMESPACE: EnvironmentValues.name("file-manager"),
        TRANSCRIPTION_EVENT_NAMESPACE: EnvironmentValues.name("transcription"),
        TRANSLATION_EVENT_NAMESPACE: EnvironmentValues.name("translation"),
    },
    check: (values) => values.FILE_MANAGER_REVOKES_BY_BUS === true && values.FILE_MANAGER_TRANSPORT !== "bus"
        ? ["FILE_MANAGER_REVOKES_BY_BUS needs FILE_MANAGER_TRANSPORT=bus: through the API the grants are revoked with FILE_MANAGER_URL"]
        : [],
};

/**
 * How the captioning reaches the other services. The file manager is reached
 * as `FILE_MANAGER_TRANSPORT` says, and needs `FILE_MANAGER_URL` only with
 * `api`. Transcription and
 * translation are asked by orders on the bus (`bus`), through their API
 * (`api`), or by orders with their API as a fallback when no event arrives in
 * `POLL_FALLBACK_MS` (`both`); a poll waits `POLL_INTERVAL_MS` while the remote work is young
 * and longer as it ages, a tenth of its age, up to `POLL_MAX_INTERVAL_MS`. Keys are read from their `*_KEY_FILE` when it is
 * set, otherwise from `*_KEY`.
 */
export const DependenciesEnvironmentSchema: EnvironmentSection = {
    shape: {
        FILE_MANAGER_URL: z.url({ protocol: /^https?$/ }).optional(),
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
        POLL_MAX_INTERVAL_MS: EnvironmentValues.integer(600_000, 100),
        POLL_FALLBACK_MS: EnvironmentValues.integer(600_000, 1000),
        MEDIA_GRANT_SECONDS: EnvironmentValues.integer(3_600, 60, 7 * 86_400),
        TRANSCRIPTION_MEDIA_ON_DEMAND: EnvironmentValues.flag(true),
    },
    check: (values) => {
        const problems: string[] = [];
        const throughApi = values.SERVICES_TRANSPORT !== "bus";
        const onBus = values.SERVICES_TRANSPORT !== "api" || values.FILE_MANAGER_TRANSPORT === "bus";

        if (values.FILE_MANAGER_TRANSPORT === "api" && !values.FILE_MANAGER_URL) problems.push("FILE_MANAGER_TRANSPORT=api needs FILE_MANAGER_URL");
        if (throughApi && !values.TRANSCRIPTION_URL) problems.push(`SERVICES_TRANSPORT=${String(values.SERVICES_TRANSPORT)} needs TRANSCRIPTION_URL`);
        if (throughApi && !values.TRANSLATION_URL) problems.push(`SERVICES_TRANSPORT=${String(values.SERVICES_TRANSPORT)} needs TRANSLATION_URL`);
        if (onBus && values.EVENTS_ENABLED === false) problems.push("EVENTS_ENABLED=false stops every order on the bus: set SERVICES_TRANSPORT=api and FILE_MANAGER_TRANSPORT=api, or turn events on");

        return problems;
    },
};
