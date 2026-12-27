import { ConfigService } from "@nestjs/config";
import { IgnoredEventError, type EventMessage } from "@resilientmq/core";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ServiceKeyStore } from "../../src/modules/auth/service-key.store";
import { FieldSealer } from "../../src/modules/events/security/field-sealer";
import { MessageGuard } from "../../src/modules/events/security/message-guard";
import { MessageKeys } from "../../src/modules/events/security/message-keys";
import { MessageSigner } from "../../src/modules/events/security/message-signer";

const MESSAGE_ID = "6b0f6c3e-2d1a-4f0e-9a51-1f2e3d4c5b6a";

/**
 * Runs the `keys` command in this process: imports its entry, which runs on
 * import, with the arguments in `process.argv`, and captures what it writes and
 * the status it exits with.
 *
 * @param args - The arguments of the command.
 * @returns What it wrote to each stream and its exit status.
 */
async function keys(...args: string[]): Promise<{ stdout: string; stderr: string; status: number }> {
    const argv = process.argv;
    let stdout = "";
    let stderr = "";
    let status: number | undefined;
    const spies = [
        vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
            stdout += String(chunk);

            return true;
        }),
        vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
            stderr += String(chunk);

            return true;
        }),
        vi.spyOn(process, "exit").mockImplementation((code) => {
            status = Number(code);

            return undefined as never;
        }),
    ];

    try {
        process.argv = [argv[0]!, "main.keys", ...args];
        vi.resetModules();
        await import("../../src/main.keys");
        await vi.waitFor(() => expect(stdout !== "" || status !== undefined).toBe(true), { timeout: 10_000 });
    } finally {
        process.argv = argv;
        for (const spy of spies) spy.mockRestore();
    }

    return { stdout, stderr, status: status ?? 0 };
}

/**
 * The JSON entries the command printed, in order.
 *
 * @param output - What the command wrote to stdout.
 * @returns The parsed entries.
 */
const entries = (output: string): any[] => [...output.matchAll(/^\{$[\s\S]*?^\}$/gm)].map(([block]) => JSON.parse(block));

describe("the keys command, for a service key", () => {
    async function issue(...args: string[]): Promise<{ key: string; entry: any }> {
        const { stdout, stderr, status } = await keys(...args);

        expect({ stderr, status }).toEqual({ stderr: "", status: 0 });

        return { key: /^Key \(shown once.*\n(.+)$/m.exec(stdout)![1]!, entry: entries(stdout)[0] };
    }

    function storeOf(entry: unknown): ServiceKeyStore {
        writeFileSync(process.env.AUTH_KEYS_FILE!, JSON.stringify({ keys: [entry] }));

        return new ServiceKeyStore(new ConfigService({ AUTH_KEYS_FILE: process.env.AUTH_KEYS_FILE, AUTH_KEYS_RELOAD_SECONDS: 1 }));
    }

    it("prints a key that the printed entry identifies with its id and scopes, and no changed secret", async () => {
        const { key, entry } = await issue("--id", "ingest", "--scopes", "captionings:read, captionings:write");
        const store = storeOf(entry);
        const identity = await store.identify(key);

        expect(identity).toMatchObject({ subject: "key:ingest", method: "key" });
        expect([...identity!.scopes]).toEqual(["captionings:read", "captionings:write"]);
        expect(await store.identify(`${key.slice(0, -1)}${key.endsWith("A") ? "B" : "A"}`)).toBeNull();
        expect(JSON.stringify(entry)).not.toContain(key.slice(key.indexOf(".") + 1));
        expect(entry).not.toHaveProperty("expires_at");
    });

    it("writes the expiry date in the form the store reads, which accepts the key until then", async () => {
        const { key, entry } = await issue("--id", "ingest", "--scopes", "captionings:read", "--expires", "2099-12-31T02:00:00+02:00");

        expect(entry.expires_at).toBe("2099-12-31T00:00:00.000Z");
        expect(await storeOf(entry).identify(key)).not.toBeNull();
    });

    it.each([
        ["a date", "2099-12-31", "2099-12-31T00:00:00.000Z"],
        ["a time without seconds in UTC", "2099-12-31T10:30Z", "2099-12-31T10:30:00.000Z"],
    ])("accepts %s as the expiry date", async (_case, given, written) => {
        const { entry } = await issue("--id", "ingest", "--scopes", "captionings:read", "--expires", given);

        expect(entry.expires_at).toBe(written);
    });

    it("issues a key with a past expiry date, which the store refuses", async () => {
        const { key, entry } = await issue("--id", "ingest", "--scopes", "captionings:read", "--expires", "2020-01-01T00:00:00Z");

        expect(entry.expires_at).toBe("2020-01-01T00:00:00.000Z");
        expect(await storeOf(entry).identify(key)).toBeNull();
        expect(await storeOf({ ...entry, expires_at: null }).identify(key)).not.toBeNull();
    });
});

describe("the keys command, for event keys", () => {
    const body = { uuid: MESSAGE_ID, media: { url: "https://media.example.org/grants/abc" } };

    async function issue(...args: string[]) {
        const { stdout, stderr, status } = await keys("--event-keys", "--namespace", "captioning", ...args);

        expect({ stderr, status }).toEqual({ stderr: "", status: 0 });

        const [signingKey, encryptionKey] = [...stdout.matchAll(/-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----\n/g)].map(([block]) => block);
        const [trusted, recipient] = entries(stdout);
        const folder = mkdtempSync(path.join(tmpdir(), "captioning-service-keys-"));
        const file = (name: string, content: string): string => {
            const at = path.join(folder, name);

            writeFileSync(at, content);

            return at;
        };
        const loaded = new MessageKeys(new ConfigService({
            EVENT_SIGNING_KEY_FILE: file("signing.pem", signingKey!),
            EVENT_ENCRYPTION_KEY_FILE: file("encryption.pem", encryptionKey!),
            EVENT_TRUSTED_KEYS_FILE: file("trusted.json", JSON.stringify({ keys: [trusted] })),
            EVENT_RECIPIENT_KEYS_FILE: file("recipients.json", JSON.stringify({ keys: [recipient] })),
        }));
        const guard = new MessageGuard(new ConfigService({ EVENT_SIGNATURE_CHECK: "require", EVENT_ENCRYPTION_CHECK: "require" }), loaded);
        const send = (type: string): EventMessage => {
            const payload = { ...body, media: { url: new FieldSealer(loaded).seal(body.media.url, "captioning", type, "media.url") } };
            const headers = new MessageSigner(loaded).headersFor({ type, messageId: MESSAGE_ID, payload });

            return { messageId: MESSAGE_ID, type, payload, properties: { headers: { ...headers } } };
        };

        return { stdout, trusted, loaded, guard, send };
    }

    it("prints keys and entries with which a signed and sealed message passes", async () => {
        const { stdout, loaded, guard, send } = await issue();
        const event = send("captioning.captions_ready");

        expect(event.payload).not.toEqual(body);
        expect(() => guard.check(event, { "captioning.captions_ready": ["media.url"] })).not.toThrow();
        expect(event.payload).toEqual(body);
        expect(guard.signerOf(event)?.name).toBe("captioning");
        expect(stdout).toContain(`fingerprint ${loaded.signing!.fingerprint}`);
        expect(stdout).toContain(`fingerprint ${[...loaded.opening.keys()][0]}`);
    });

    it("lets the signing key sign the events of its namespace only, by default", async () => {
        const { trusted, guard, send } = await issue();

        expect(trusted.types).toEqual(["captioning.*"]);
        expect(() => guard.check(send("transcription.transcribe_media"))).toThrow(IgnoredEventError);
    });

    it("lets the signing key sign the types of --types", async () => {
        const { trusted, guard, send } = await issue("--types", "captioning.*, transcription.transcribe_media");

        expect(trusted.types).toEqual(["captioning.*", "transcription.transcribe_media"]);
        expect(() => guard.check(send("captioning.captions_ready"))).not.toThrow();
        expect(() => guard.check(send("transcription.transcribe_media"))).not.toThrow();
        expect(() => guard.check(send("translation.translate_captions"))).toThrow(/may not sign translation.translate_captions/);
    });
});

describe("the keys command, when its arguments are wrong", () => {
    it.each([
        ["a missing id", ["--scopes", "captionings:read"], "--id is required"],
        ["an invalid id", ["--id", "in.gest", "--scopes", "captionings:read"], "--id is required"],
        ["an unknown scope", ["--id", "ingest", "--scopes", "captionings:read,everything"], "--scopes takes"],
        ["an invalid date", ["--id", "ingest", "--scopes", "captionings:read", "--expires", "never"], "--expires must be"],
        ["an empty id", ["--id", "", "--scopes", "captionings:read"], "--id is required"],
        ["empty scopes", ["--id", "ingest", "--scopes", ""], "--scopes takes"],
        ["an empty date", ["--id", "ingest", "--scopes", "captionings:read", "--expires", ""], "--expires must be"],
        ["a date that is not ISO 8601", ["--id", "ingest", "--scopes", "captionings:read", "--expires", "March 7 2030"], "--expires must be"],
        ["a time without an offset", ["--id", "ingest", "--scopes", "captionings:read", "--expires", "2030-01-01T10:00:00"], "a time needs Z or an offset"],
        ["a day that does not exist", ["--id", "ingest", "--scopes", "captionings:read", "--expires", "2030-02-31"], "--expires must be"],
        ["a time on a day that does not exist", ["--id", "ingest", "--scopes", "captionings:read", "--expires", "2030-02-31T00:00:00Z"], "--expires must be"],
        ["an empty namespace", ["--event-keys", "--namespace", ""], "--namespace is required"],
        ["empty types", ["--event-keys", "--namespace", "captioning", "--types", ""], "--types takes"],
        ["types with no type left", ["--event-keys", "--namespace", "captioning", "--types", " , "], "--types takes"],
        ["an invalid namespace", ["--event-keys", "--namespace", "Bad Namespace"], "--namespace is required"],
        ["an unknown flag", ["--id", "ingest", "--scopes", "captionings:read", "--secret", "chosen"], "Unknown option '--secret'"],
    ])("exits with 1 and prints no key for %s", async (_case, args, reason) => {
        const { stdout, stderr, status } = await keys(...args);

        expect(status).toBe(1);
        expect(stderr).toContain(reason);
        expect(stdout).toBe("");
    });
});
