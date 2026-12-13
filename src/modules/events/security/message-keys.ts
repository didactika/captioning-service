import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { readFileSync } from "node:fs";
import type { KeyObject } from "node:crypto";
import EventCrypto from "./event-crypto";
import type { LoadedTrustedKey, RecipientKey, TrustedSigningKey } from "../../../types/events/message-security.types";

const PEM_BLOCK = /-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----/g;

/**
 * The keys of the messages, read once from the files the environment names;
 * a missing or broken file stops the process at start, never later. A service
 * rotates keys by listing the new one next to the old one and restarting.
 */
@Injectable()
export class MessageKeys {
    /** The Ed25519 key the service signs with, when it signs. */
    public readonly signing: { readonly key: KeyObject; readonly fingerprint: string } | null;

    /** The keys whose signatures the service trusts, by fingerprint. */
    public readonly trusted: ReadonlyMap<string, LoadedTrustedKey>;

    /** The X25519 keys the service opens sealed fields with, by fingerprint. */
    public readonly opening: ReadonlyMap<string, KeyObject>;

    /** The X25519 key of each receiver fields are sealed for, by namespace. */
    public readonly recipients: ReadonlyMap<string, KeyObject>;

    public constructor(config: ConfigService) {
        const signingFile = config.get<string>("EVENT_SIGNING_KEY_FILE") ?? "";
        const trustedFile = config.get<string>("EVENT_TRUSTED_KEYS_FILE") ?? "";
        const openingFile = config.get<string>("EVENT_ENCRYPTION_KEY_FILE") ?? "";
        const recipientsFile = config.get<string>("EVENT_RECIPIENT_KEYS_FILE") ?? "";

        this.signing = signingFile ? MessageKeys.signingKey(signingFile) : null;
        this.trusted = trustedFile ? MessageKeys.trustedKeys(trustedFile) : new Map();
        this.opening = openingFile ? MessageKeys.openingKeys(openingFile) : new Map();
        this.recipients = recipientsFile ? MessageKeys.recipientKeys(recipientsFile) : new Map();
    }

    private static signingKey(file: string): { key: KeyObject; fingerprint: string } {
        const key = MessageKeys.read(file, "EVENT_SIGNING_KEY_FILE", (text) => EventCrypto.privateKey(text, "ed25519"));

        return { key, fingerprint: EventCrypto.fingerprint(key) };
    }

    private static trustedKeys(file: string): Map<string, LoadedTrustedKey> {
        return MessageKeys.read(file, "EVENT_TRUSTED_KEYS_FILE", (text) => {
            const entries = (JSON.parse(text) as { keys?: TrustedSigningKey[] }).keys;

            if (!Array.isArray(entries)) throw new Error("expected {\"keys\": [...]}");

            return new Map(entries.map((entry) => {
                const key = EventCrypto.publicKey(entry.public_key, "ed25519");
                const fingerprint = EventCrypto.fingerprint(key);

                return [fingerprint, { fingerprint, name: entry.name ?? fingerprint, key, types: entry.types ?? [] }];
            }));
        });
    }

    private static openingKeys(file: string): Map<string, KeyObject> {
        return MessageKeys.read(file, "EVENT_ENCRYPTION_KEY_FILE", (text) => {
            const blocks = text.match(PEM_BLOCK) ?? [];

            if (blocks.length === 0) throw new Error("expected one or more X25519 private keys in PEM");

            return new Map(blocks.map((block) => {
                const key = EventCrypto.privateKey(block, "x25519");

                return [EventCrypto.fingerprint(key), key];
            }));
        });
    }

    private static recipientKeys(file: string): Map<string, KeyObject> {
        return MessageKeys.read(file, "EVENT_RECIPIENT_KEYS_FILE", (text) => {
            const entries = (JSON.parse(text) as { keys?: RecipientKey[] }).keys;

            if (!Array.isArray(entries)) throw new Error("expected {\"keys\": [...]}");

            const keys = new Map<string, KeyObject>();

            for (const entry of entries) if (!keys.has(entry.namespace)) keys.set(entry.namespace, EventCrypto.publicKey(entry.public_key, "x25519"));

            return keys;
        });
    }

    private static read<T>(file: string, variable: string, parse: (text: string) => T): T {
        try {
            return parse(readFileSync(file, "utf8"));
        } catch (error) {
            throw new Error(`${variable} (${file}) could not be read: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
        }
    }
}
