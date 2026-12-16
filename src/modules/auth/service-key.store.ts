import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { verify } from "@node-rs/argon2";
import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import HashUtils from "../../shared/utils/hash.utils";
import ServiceKeyFormat from "./service-key.format";
import type { Identity, ServiceKeyEntry } from "../../types/auth/identity.types";

const KeysFileSchema = z.object({
    keys: z.array(z.object({
        id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
        hash: z.string().startsWith("$argon2id$"),
        scopes: z.array(z.string()).min(1),
        expires_at: z.iso.datetime({ offset: true }).nullable().optional(),
        disabled: z.boolean().optional(),
    }).strict()),
}).strict();

const CACHE_SECONDS = 60;

const CACHE_LIMIT = 10_000;

/**
 * The service keys, read from `AUTH_KEYS_FILE` and read again when the file
 * changes, so that a key is added, rotated or revoked without restarting.
 *
 * Checking an Argon2id fingerprint costs tens of milliseconds on purpose. A key
 * that passed is remembered for a minute by the SHA-256 of the whole key, so a
 * busy client does not pay that on every call; a revoked key stops working as
 * soon as the file is read again, and a key stops working at its expiry date
 * even while it is remembered.
 */
@Injectable()
export class ServiceKeyStore {
    private readonly logger = new Logger(ServiceKeyStore.name);

    private entries = new Map<string, ServiceKeyEntry>();

    private readonly passed = new Map<string, { identity: Identity; until: number }>();

    private loadedMtime = -1;

    private checkedAt = 0;

    public constructor(private readonly config: ConfigService) {}

    /**
     * Whether service keys are configured at all.
     *
     * @returns Whether they are.
     */
    public enabled(): boolean {
        return Boolean(this.config.get<string>("AUTH_KEYS_FILE"));
    }

    /**
     * Checks a service key.
     *
     * @param value - The key the client sent.
     * @returns The identity, or null when the key is not valid.
     */
    public async identify(value: string): Promise<Identity | null> {
        const parsed = ServiceKeyFormat.read(value);

        if (!parsed || !this.enabled()) return null;

        await this.reloadIfChanged();

        const fingerprint = HashUtils.sha256(value);
        const remembered = this.passed.get(fingerprint);
        const entry = this.entries.get(parsed.id);

        if (!entry || entry.disabled || (entry.expires_at && Date.parse(entry.expires_at) <= Date.now())) return null;
        if (remembered && remembered.until > Date.now()) return remembered.identity;
        if (!(await verify(entry.hash, parsed.secret).catch(() => false))) return null;

        const identity: Identity = {
            subject: `key:${entry.id}`,
            method: "key",
            scopes: new Set(entry.scopes),
        };

        if (this.passed.size >= CACHE_LIMIT) this.passed.clear();

        this.passed.set(fingerprint, { identity, until: Date.now() + CACHE_SECONDS * 1000 });

        return identity;
    }

    /**
     * Reads the keys file again when it changed, at most once per
     * `AUTH_KEYS_RELOAD_SECONDS`. A file that does not parse leaves the keys as
     * they were and says so in the log.
     */
    private async reloadIfChanged(): Promise<void> {
        const every = this.config.getOrThrow<number>("AUTH_KEYS_RELOAD_SECONDS") * 1000;

        if (this.loadedMtime >= 0 && Date.now() - this.checkedAt < every) return;

        this.checkedAt = Date.now();

        const file = this.config.getOrThrow<string>("AUTH_KEYS_FILE");
        const info = await stat(file).catch(() => null);

        if (!info || info.mtimeMs === this.loadedMtime) return;

        try {
            const parsed = KeysFileSchema.parse(JSON.parse(await readFile(file, "utf8")));

            this.entries = new Map(parsed.keys.map((entry) => [entry.id, entry]));
            this.passed.clear();
            this.loadedMtime = info.mtimeMs;
            this.logger.log(`Loaded ${this.entries.size} service keys`);
        } catch (error) {
            this.logger.error(`The keys file could not be read; the previous keys stay: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}
