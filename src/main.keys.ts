import { hash } from "@node-rs/argon2";
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { SCOPES } from "./types/auth/identity.types";
import ServiceKeyFormat from "./modules/auth/service-key.format";

/**
 * `keys`: creates a service key. Prints the key once, for whoever will use it,
 * and the entry to add to `AUTH_KEYS_FILE`, which holds only its Argon2id
 * fingerprint. Nothing is written anywhere.
 *
 *     node dist/main.keys.js --id ingest --scopes captionings:read,captionings:write [--expires 2027-12-31T00:00:00Z]
 *
 * @returns Resolves once both have been printed.
 */
async function main(): Promise<void> {
    const { values } = parseArgs({
        options: {
            id: { type: "string" },
            scopes: { type: "string" },
            expires: { type: "string" },
        },
    });

    if (!values.id || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(values.id)) throw new Error("--id is required: letters, digits, _ and -");

    const scopes = (values.scopes ?? "").split(",").map((one) => one.trim()).filter(Boolean);
    const unknown = scopes.filter((scope) => !(SCOPES as readonly string[]).includes(scope));

    if (scopes.length === 0 || unknown.length > 0) throw new Error(`--scopes takes a comma-separated list of: ${SCOPES.join(", ")}`);
    if (values.expires && Number.isNaN(Date.parse(values.expires))) throw new Error("--expires must be an ISO 8601 date");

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
