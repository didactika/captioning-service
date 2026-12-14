import { z } from "zod";
import EnvironmentValues from "./environment-values";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * The HTTP server: where it listens, the address it is reached at, who may call
 * it from a browser, how much it accepts and which extra API modules it loads.
 */
export const ApiEnvironmentSchema: EnvironmentSection = {
    shape: {
        APP_PORT: EnvironmentValues.integer(3000, 1, 65_535),
        PUBLIC_BASE_URL: z
            .url({ protocol: /^https?$/ })
            .transform((value) => value.replace(/\/+$/, "")),
        CORS_ORIGINS: EnvironmentValues.list(),
        RATE_LIMIT_PER_MINUTE: EnvironmentValues.integer(600, 1),
        BODY_LIMIT_BYTES: EnvironmentValues.integer(16 * 1024 * 1024, 1024),
        TRUST_PROXY: EnvironmentValues.flag(false),
        EXTENSION_MODULES: EnvironmentValues.list(),
        CONTRACTS_DIR: z.string().min(1).default("docs/api"),
    },
};
