import type { Identity } from "./identity.types";

/** The part of a Fastify request this code reads. */
export interface RequestLike {
    headers: Record<string, string | string[] | undefined>;
    identity?: Identity;
    method?: string;
    /** The address of the client, as Fastify read it (`TRUST_PROXY` decides whether from `X-Forwarded-For`). */
    ip?: string;
    routeOptions?: { url?: string };
}
