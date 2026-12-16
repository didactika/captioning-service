import type { KeyObject } from "node:crypto";

/**
 * How a receiver treats the signatures of the messages it takes:
 * `off` does not look at them, `verify` rejects a message whose signature is
 * present but wrong or from an unknown key and takes unsigned ones, `require`
 * rejects every message that is not signed by a trusted key.
 */
export type SignatureCheck = "off" | "verify" | "require";

/**
 * How a receiver treats the fields it expects sealed: `off` opens what comes
 * sealed and takes what comes in clear, `require` rejects a message whose
 * expected fields come in clear.
 */
export type EncryptionCheck = "off" | "require";

/** A key whose signatures a receiver trusts, as `EVENT_TRUSTED_KEYS_FILE` lists it. */
export interface TrustedSigningKey {
    /** A name for the logs, such as the service that holds the private key. */
    readonly name?: string;
    /** The Ed25519 public key, in PEM. */
    readonly public_key: string;
    /** The message types the key may sign; `*` at the end matches any suffix. Every type when omitted. */
    readonly types?: readonly string[];
}

/** The public key of a service that fields are sealed for, as `EVENT_RECIPIENT_KEYS_FILE` lists it. */
export interface RecipientKey {
    /** The namespace of the receiver, as in its routing keys. */
    readonly namespace: string;
    /** The X25519 public key, in PEM. */
    readonly public_key: string;
}

/** The headers a signed message carries. */
export interface SignatureHeaders {
    /** The fingerprint of the signing key: the first 16 bytes of the SHA-256 of its raw public key, in hexadecimal. */
    readonly "x-signature-key": string;
    /** The Ed25519 signature of the canonical message, in base64url. */
    readonly "x-signature": string;
}

/** The parts of a message a signature covers. */
export interface SignedContent {
    /** The type, which is also the routing key. */
    readonly type: string;
    /** The message id. */
    readonly messageId: string;
    /** The body. */
    readonly payload: unknown;
}

/** The fields a receiver expects sealed, by message type, as dotted paths into the body. */
export type SealedPaths = Readonly<Record<string, readonly string[]>>;

/** A trusted signing key, read and ready to check signatures. */
export interface LoadedTrustedKey {
    /** Its fingerprint, as signers put it in `x-signature-key`. */
    readonly fingerprint: string;
    /** Its name for the logs; the fingerprint when the file gives none. */
    readonly name: string;
    /** The Ed25519 public key. */
    readonly key: KeyObject;
    /** The message types it may sign; every type when empty. */
    readonly types: readonly string[];
}
