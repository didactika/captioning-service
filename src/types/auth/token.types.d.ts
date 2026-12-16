import type { importSPKI } from "jose";

/** A public key read from a PEM file. */
export type PublicKey = Awaited<ReturnType<typeof importSPKI>>;
