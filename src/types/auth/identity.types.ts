/** Every scope the API knows. */
export const SCOPES = [
    "captionings:read",
    "captionings:write",
    "captionings:read_all",
    "operations:read",
] as const;

/** One scope of the API. */
export type Scope = (typeof SCOPES)[number];

/** Who is calling, and what it may do. */
export interface Identity {
    /** The service key id or the subject of the token. */
    readonly subject: string;
    /** How it proved who it is. */
    readonly method: "key" | "token";
    readonly scopes: ReadonlySet<string>;
}

/** One service key as the keys file declares it. */
export interface ServiceKeyEntry {
    readonly id: string;
    /** Argon2id fingerprint of the secret part of the key. */
    readonly hash: string;
    readonly scopes: readonly string[];
    readonly expires_at?: string | null;
    readonly disabled?: boolean;
}
