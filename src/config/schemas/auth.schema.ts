import { z } from "zod";
import EnvironmentValues from "./environment-values";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * Who may call the API.
 *
 * Two ways, usable together: service keys kept as Argon2id fingerprints in a
 * file that is read again while the service runs, and JWTs signed by an issuer
 * the service trusts, checked against its public keys. At least one has to be
 * configured.
 */
export const AuthEnvironmentSchema: EnvironmentSection = {
    shape: {
        AUTH_KEYS_FILE: z.string().min(1).optional(),
        AUTH_KEYS_RELOAD_SECONDS: EnvironmentValues.integer(30, 1),
        AUTH_JWT_ISSUER: z.string().min(1).optional(),
        AUTH_JWT_AUDIENCE: z.string().min(1).optional(),
        AUTH_JWT_JWKS_URL: z.url({ protocol: /^https?$/ }).optional(),
        AUTH_JWT_PUBLIC_KEY_FILE: z.string().min(1).optional(),
        AUTH_JWT_ALGORITHMS: EnvironmentValues.list(["RS256", "PS256", "ES256", "EdDSA"]),
        AUTH_JWT_SCOPE_CLAIM: z.string().min(1).default("scope"),
    },
    check: (values) => {
        const problems: string[] = [];
        const jwt = Boolean(values.AUTH_JWT_ISSUER);

        if (!values.AUTH_KEYS_FILE && !jwt) problems.push("set AUTH_KEYS_FILE, AUTH_JWT_ISSUER or both: nobody could call the API");
        if (jwt && !values.AUTH_JWT_AUDIENCE) problems.push("AUTH_JWT_AUDIENCE is required with AUTH_JWT_ISSUER");
        if (jwt && !values.AUTH_JWT_JWKS_URL && !values.AUTH_JWT_PUBLIC_KEY_FILE) {
            problems.push("AUTH_JWT_JWKS_URL or AUTH_JWT_PUBLIC_KEY_FILE is required with AUTH_JWT_ISSUER");
        }

        return problems;
    },
};
