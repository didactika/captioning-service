import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Writes a fresh Ed25519 signing key and the file of keys that trust it.
 *
 * @param types - The message types the key may sign; every type when empty.
 * @returns The paths of the private key and of the trusted keys file.
 */
export function signingKeyFiles(types: readonly string[] = []): { privateKey: string; trusted: string } {
    const folder = mkdtempSync(join(tmpdir(), "event-keys-"));
    const pair = generateKeyPairSync("ed25519");
    const privateKey = join(folder, "signing.pem");
    const trusted = join(folder, "trusted.json");

    writeFileSync(privateKey, pair.privateKey.export({ type: "pkcs8", format: "pem" }));
    writeFileSync(trusted, JSON.stringify({ keys: [{ name: "example-signer", public_key: pair.publicKey.export({ type: "spki", format: "pem" }), ...(types.length ? { types } : {}) }] }));

    return { privateKey, trusted };
}

/**
 * Writes a fresh X25519 key of a receiver and the file of recipient keys a
 * sender reads.
 *
 * @param namespace - The namespace of the receiver.
 * @returns The paths of its private key and of the recipient keys file.
 */
export function encryptionKeyFiles(namespace: string): { privateKey: string; recipients: string } {
    const folder = mkdtempSync(join(tmpdir(), "event-keys-"));
    const pair = generateKeyPairSync("x25519");
    const privateKey = join(folder, "encryption.pem");
    const recipients = join(folder, "recipients.json");

    writeFileSync(privateKey, pair.privateKey.export({ type: "pkcs8", format: "pem" }));
    writeFileSync(recipients, JSON.stringify({ keys: [{ namespace, public_key: pair.publicKey.export({ type: "spki", format: "pem" }) }] }));

    return { privateKey, recipients };
}
