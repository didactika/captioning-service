import { z } from "zod";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * Signatures and sealed fields of the messages on the bus. Every part is
 * optional and off by default: a service may sign what it sends without
 * checking what it takes, check without signing, seal fields for some
 * receivers only, or do none of it. The transport itself is protected by
 * TLS when `RABBITMQ_URL` starts with `amqps://`.
 */
export const MessageSecurityEnvironmentSchema: EnvironmentSection = {
    shape: {
        EVENT_SIGNING_KEY_FILE: z.string().default(""),
        EVENT_SIGNATURE_CHECK: z.enum(["off", "verify", "require"]).default("off"),
        EVENT_TRUSTED_KEYS_FILE: z.string().default(""),
        EVENT_ENCRYPTION_KEY_FILE: z.string().default(""),
        EVENT_ENCRYPTION_CHECK: z.enum(["off", "require"]).default("off"),
        EVENT_RECIPIENT_KEYS_FILE: z.string().default(""),
    },
    check: (values) => {
        const problems: string[] = [];

        if (values.EVENT_SIGNATURE_CHECK !== "off" && !values.EVENT_TRUSTED_KEYS_FILE) problems.push("EVENT_SIGNATURE_CHECK needs EVENT_TRUSTED_KEYS_FILE");
        if (values.EVENT_ENCRYPTION_CHECK !== "off" && !values.EVENT_ENCRYPTION_KEY_FILE) problems.push("EVENT_ENCRYPTION_CHECK needs EVENT_ENCRYPTION_KEY_FILE");

        return problems;
    },
};
