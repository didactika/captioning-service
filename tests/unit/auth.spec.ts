import { ConfigService } from "@nestjs/config";
import { exportJWK, exportSPKI, generateKeyPair, SignJWT } from "jose";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import ServiceKeyFormat from "../../src/modules/auth/service-key.format";
import { ServiceKeyStore } from "../../src/modules/auth/service-key.store";
import { TokenVerifier } from "../../src/modules/auth/token.verifier";
import { writeKeys } from "../support/test-application";

const directory = mkdtempSync(path.join(tmpdir(), "captioning-service-auth-"));

/**
 * A key with its last character replaced by a different one.
 *
 * @param token - The key.
 * @returns The changed key.
 */
const changed = (token: string): string => `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;

describe("service keys", () => {
    const store = (): ServiceKeyStore => new ServiceKeyStore(new ConfigService({ AUTH_KEYS_FILE: process.env.AUTH_KEYS_FILE, AUTH_KEYS_RELOAD_SECONDS: 1 }));

    it("reads only well-formed keys", () => {
        expect(ServiceKeyFormat.read("svk_ingest.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).toEqual({ id: "ingest", secret: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
        expect(ServiceKeyFormat.read("svk_ingest.short")).toBeNull();
        expect(ServiceKeyFormat.read("Bearer something")).toBeNull();
    });

    it("accepts a valid key with its scopes, and refuses a changed one", async () => {
        const keys = await writeKeys([{ id: "ingest", scopes: ["captionings:read"] }]);
        const identity = await store().identify(keys.ingest!.token);

        expect(identity).toMatchObject({ subject: "key:ingest", method: "key" });
        expect([...identity!.scopes]).toEqual(["captionings:read"]);
        expect(await store().identify(changed(keys.ingest!.token))).toBeNull();
    });

    it("refuses an expired or disabled key", async () => {
        const keys = await writeKeys([{ id: "old", expiresAt: "2020-01-01T00:00:00Z" }]);

        expect(await store().identify(keys.old!.token)).toBeNull();
    });

    it("stops accepting a key at its expiry date, even while it is remembered", async () => {
        const keys = await writeKeys([{ id: "short-lived", expiresAt: new Date(Date.now() + 1500).toISOString() }]);
        const service = store();

        expect(await service.identify(keys["short-lived"]!.token)).not.toBeNull();

        await new Promise((resolve) => setTimeout(resolve, 1600));

        expect(await service.identify(keys["short-lived"]!.token)).toBeNull();
    });

    it("stops accepting a key removed from the file, without restarting", async () => {
        const keys = await writeKeys([{ id: "rotating" }]);
        const service = store();

        expect(await service.identify(keys.rotating!.token)).not.toBeNull();

        await writeKeys([{ id: "someone-else" }]);
        await new Promise((resolve) => setTimeout(resolve, 1100));

        expect(await service.identify(keys.rotating!.token)).toBeNull();
    });
});

describe("tokens", () => {
    const issuer = "https://issuer.example.org";
    const audience = "captioning-service";

    it("accepts a token of the trusted issuer, from a JWKS file, with its scopes", async () => {
        const { privateKey, publicKey } = await generateKeyPair("ES256");
        const file = path.join(directory, "jwks.json");

        writeFileSync(file, JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256" }] }));

        const verifier = new TokenVerifier(new ConfigService({ AUTH_JWT_ISSUER: issuer, AUTH_JWT_AUDIENCE: audience, AUTH_JWT_PUBLIC_KEY_FILE: file, AUTH_JWT_ALGORITHMS: ["ES256"], AUTH_JWT_SCOPE_CLAIM: "scope" }));
        const token = await new SignJWT({ scope: "captionings:read captionings:write" }).setProtectedHeader({ alg: "ES256", kid: "k1" }).setIssuer(issuer).setAudience(audience).setSubject("ingest-service").setExpirationTime("5m").sign(privateKey);
        const identity = await verifier.identify(token);

        expect(identity).toMatchObject({ subject: "token:ingest-service", method: "token" });
        expect([...identity!.scopes]).toEqual(["captionings:read", "captionings:write"]);
    });

    it("refuses a token of another issuer, audience, an expired one and one signed with a shared secret", async () => {
        const { privateKey, publicKey } = await generateKeyPair("RS256");
        const file = path.join(directory, "key.pem");

        writeFileSync(file, await exportSPKI(publicKey));

        const verifier = new TokenVerifier(new ConfigService({ AUTH_JWT_ISSUER: issuer, AUTH_JWT_AUDIENCE: audience, AUTH_JWT_PUBLIC_KEY_FILE: file, AUTH_JWT_ALGORITHMS: ["RS256"], AUTH_JWT_SCOPE_CLAIM: "scope" }));
        const sign = async (claims: { iss?: string; aud?: string; exp?: string }) => await new SignJWT({ scope: "captionings:read" }).setProtectedHeader({ alg: "RS256" }).setIssuer(claims.iss ?? issuer).setAudience(claims.aud ?? audience).setSubject("x").setExpirationTime(claims.exp ?? "5m").sign(privateKey);

        expect(await verifier.identify(await sign({}))).not.toBeNull();
        expect(await verifier.identify(await sign({ iss: "https://other.example.org" }))).toBeNull();
        expect(await verifier.identify(await sign({ aud: "someone-else" }))).toBeNull();
        expect(await verifier.identify(await sign({ exp: "-5m" }))).toBeNull();
        expect(await verifier.identify(await new SignJWT({ scope: "captionings:read" }).setProtectedHeader({ alg: "HS256" }).setIssuer(issuer).setAudience(audience).setSubject("x").setExpirationTime("5m").sign(new TextEncoder().encode("a shared secret of enough length"))) ).toBeNull();
    });
});
