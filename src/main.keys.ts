import { hash } from "@node-rs/argon2";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { z } from "zod";
import { SCOPES } from "./modules/auth/scopes";
import ServiceKeyFormat from "./modules/auth/service-key.format";
import EventCrypto from "./modules/events/security/event-crypto";

const ExpiresSchema = z.union([z.iso.date(), z.iso.datetime({ offset: true }), z.iso.datetime({ offset: true, precision: -1 })]);

/**
 * `keys`: creates a service key. Prints the key once, for whoever will use it,
 * and the entry to add to `AUTH_KEYS_FILE`, which holds only its Argon2id
 * fingerprint. Nothing is written anywhere.
 *
 *     node dist/main.keys.js --id ingest --scopes captionings:read,captionings:write [--expires 2027-12-31T00:00:00Z]
 *
 * With `--event-keys`, creates instead the keys of the messages of the
 * service: an Ed25519 key to sign what it publishes and an X25519 key to open
 * the fields sealed for it, each with the entry other services add to their
 * `EVENT_TRUSTED_KEYS_FILE` and `EVENT_RECIPIENT_KEYS_FILE`.
 *
 * The signing key may sign the events of the namespace; `--types` lists every
 * type it may sign instead, which a service that sends orders to others needs
 * (`captioning.*,transcription.transcribe_media`).
 *
 *     node dist/main.keys.js --event-keys --namespace captioning
 *
 * @returns Resolves once both have been printed.
 */
async function main(): Promise<void> {
    const { values } = parseArgs({
        options: {
            id: { type: "string" },
            scopes: { type: "string" },
            expires: { type: "string" },
            "event-keys": { type: "boolean" },
            namespace: { type: "string" },
            types: { type: "string" },
        },
    });

    if (values["event-keys"]) {
        if (!values.namespace || !/^[a-z0-9][a-z0-9._-]*$/.test(values.namespace)) throw new Error("--namespace is required with --event-keys: the EVENT_NAMESPACE of the service");

        const types = values.types?.split(",").map((type) => type.trim()).filter(Boolean) ?? [`${values.namespace}.*`];

        if (types.length === 0) throw new Error("--types takes a comma-separated list of message types");

        const signing = generateKeyPairSync("ed25519");
        const sealing = generateKeyPairSync("x25519");
        const pem = (key: typeof signing.publicKey): string => String(key.export({ type: key.type === "private" ? "pkcs8" : "spki", format: "pem" }));

        process.stdout.write([
            `EVENT_SIGNING_KEY_FILE of ${values.namespace} (keep it secret):`,
            pem(signing.privateKey),
            `Entry for the EVENT_TRUSTED_KEYS_FILE of the services that take its messages (fingerprint ${EventCrypto.fingerprint(signing.publicKey)}):`,
            JSON.stringify({ name: values.namespace, public_key: pem(signing.publicKey), types }, null, 2),
            "",
            `EVENT_ENCRYPTION_KEY_FILE of ${values.namespace} (keep it secret):`,
            pem(sealing.privateKey),
            `Entry for the EVENT_RECIPIENT_KEYS_FILE of the services that seal fields for it (fingerprint ${EventCrypto.fingerprint(sealing.publicKey)}):`,
            JSON.stringify({ namespace: values.namespace, public_key: pem(sealing.publicKey) }, null, 2),
            "",
        ].join("\n"));

        return;
    }

    if (!values.id || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(values.id)) throw new Error("--id is required: letters, digits, _ and -");

    const scopes = (values.scopes ?? "").split(",").map((one) => one.trim()).filter(Boolean);
    const unknown = scopes.filter((scope) => !(SCOPES as readonly string[]).includes(scope));

    if (scopes.length === 0 || unknown.length > 0) throw new Error(`--scopes takes a comma-separated list of: ${SCOPES.join(", ")}`);
    if (values.expires !== undefined && !ExpiresSchema.safeParse(values.expires).success) throw new Error("--expires must be an ISO 8601 date; a time needs Z or an offset");

    const secret = randomBytes(32).toString("base64url");
    const entry = {
        id: values.id,
        hash: await hash(secret, { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 }),
        scopes,
        ...(values.expires ? { expires_at: new Date(values.expires).toISOString() } : {}),
    };

    process.stdout.write(`Key (shown once, give it to whoever will use it):\n${ServiceKeyFormat.write(values.id, secret)}\n\nEntry for AUTH_KEYS_FILE:\n${JSON.stringify(entry, null, 2)}\n`);
}

main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
});
