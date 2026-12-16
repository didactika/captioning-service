import type { RequestLike } from "./auth.types";

/** The part of the Fastify instance that registers the hook checking the credential first. */
export interface CredentialHookInstance {
    addHook(name: "onRequest", hook: (request: RequestLike & { url?: string }) => Promise<void>): void;
}
