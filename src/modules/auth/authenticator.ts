import { Injectable } from "@nestjs/common";
import ServiceKeyFormat from "./service-key.format";
import { ServiceKeyStore } from "./service-key.store";
import { TokenVerifier } from "./token.verifier";
import type { Identity } from "../../types/auth/identity.types";

/**
 * Reads the credential of a request, `Authorization: Bearer` with a service
 * key or a token of the trusted issuer, and tells whose it is. It decides
 * nothing about scopes: that is the guard's.
 */
@Injectable()
export class Authenticator {
    public constructor(
        private readonly keys: ServiceKeyStore,
        private readonly tokens: TokenVerifier,
    ) {}

    /**
     * Who sends a request.
     *
     * @param header - The `Authorization` header.
     * @returns The identity, or null when there is no valid credential.
     */
    public async identify(header: string | string[] | undefined): Promise<Identity | null> {
        const value = Array.isArray(header) ? header[0] : header;
        const match = value ? /^Bearer\s+(\S+)$/i.exec(value) : null;

        if (!match) return null;

        const credential = match[1]!;

        return credential.startsWith(ServiceKeyFormat.PREFIX) ? await this.keys.identify(credential) : await this.tokens.identify(credential);
    }
}
