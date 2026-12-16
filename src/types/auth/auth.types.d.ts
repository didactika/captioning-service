import type { Identity } from "./identity.types";

/** The part of a Fastify request this code reads. */
export interface RequestLike {
    headers: Record<string, string | string[] | undefined>;
    identity?: Identity;
    method?: string;
    routeOptions?: { url?: string };
}
