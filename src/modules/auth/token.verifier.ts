import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createLocalJWKSet, createRemoteJWKSet, importSPKI, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";

import { readFile } from "node:fs/promises";
import type { Identity } from "../../types/auth/identity.types";

/** A public key read from a PEM file. */
type PublicKey = Awaited<ReturnType<typeof importSPKI>>;

/**
 * Checks JWTs signed by the issuer the service trusts: signature with one of
 * the allowed algorithms (never `none` nor a shared secret), issuer, audience,
 * expiry and not-before, with a minute of tolerance for clocks.
 *
 * The keys come from the issuer's JWKS address, cached and refreshed by the
 * library, or from a file holding a JWKS or a PEM public key.
 */
@Injectable()
export class TokenVerifier {
    private keys: Promise<JWTVerifyGetKey | PublicKey> | null = null;

    public constructor(private readonly config: ConfigService) {}

    /**
     * Whether tokens are configured at all.
     *
     * @returns Whether they are.
     */
    public enabled(): boolean {
        return Boolean(this.config.get<string>("AUTH_JWT_ISSUER"));
    }

    /**
     * Checks a token.
     *
     * @param token - The token the client sent.
     * @returns The identity, or null when the token is not valid.
     */
    public async identify(token: string): Promise<Identity | null> {
        if (!this.enabled()) return null;

        try {
            const keys = await this.loadKeys();
            const options = {
                issuer: this.config.getOrThrow<string>("AUTH_JWT_ISSUER"),
                audience: this.config.getOrThrow<string>("AUTH_JWT_AUDIENCE"),
                algorithms: this.config.getOrThrow<string[]>("AUTH_JWT_ALGORITHMS"),
                clockTolerance: 60,
                requiredClaims: ["sub", "exp"],
            };
            const { payload } = typeof keys === "function" ? await jwtVerify(token, keys, options) : await jwtVerify(token, keys, options);

            return this.identityOf(payload);
        } catch {
            return null;
        }
    }

    /**
     * The identity a verified payload carries.
     *
     * @param payload - The claims.
     * @returns The identity.
     */
    private identityOf(payload: JWTPayload): Identity {
        const scopeClaim = payload[this.config.getOrThrow<string>("AUTH_JWT_SCOPE_CLAIM")];
        const scopes = Array.isArray(scopeClaim) ? scopeClaim.map(String) : typeof scopeClaim === "string" ? scopeClaim.split(" ").filter(Boolean) : [];

        return { subject: `token:${payload.sub ?? "unknown"}`, method: "token", scopes: new Set(scopes) };
    }

    /**
     * The keys of the issuer, built once.
     *
     * @returns A key resolver or a key.
     */
    private async loadKeys(): Promise<JWTVerifyGetKey | PublicKey> {
        this.keys ??= (async () => {
            const jwks = this.config.get<string>("AUTH_JWT_JWKS_URL");

            if (jwks) return createRemoteJWKSet(new URL(jwks), { cooldownDuration: 30_000, cacheMaxAge: 600_000 });

            const text = await readFile(this.config.getOrThrow<string>("AUTH_JWT_PUBLIC_KEY_FILE"), "utf8");

            if (text.trim().startsWith("{")) return createLocalJWKSet(JSON.parse(text) as Parameters<typeof createLocalJWKSet>[0]);

            return await importSPKI(text, this.config.getOrThrow<string[]>("AUTH_JWT_ALGORITHMS")[0] ?? "RS256");
        })();

        return await this.keys;
    }
}
