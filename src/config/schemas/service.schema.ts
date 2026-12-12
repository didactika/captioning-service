import { z } from "zod";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * What every process reads about itself: its name and how much it logs.
 */
export const ServiceEnvironmentSchema: EnvironmentSection = {
    shape: {
        SERVICE_NAME: z.string().min(1).default("captioning-service"),
        SERVICE_ENVIRONMENT: z.enum(["development", "test", "production"]).default("production"),
        SERVICE_LOG_LEVEL: z
            .enum(["ERROR", "WARN", "INFO", "DEBUG", "VERBOSE", "NONE"])
            .optional(),
    },
};
