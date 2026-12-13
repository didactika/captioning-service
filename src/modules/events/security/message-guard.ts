import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { IgnoredEventError, type EventMessage, type Middleware } from "@resilientmq/core";
import EventCrypto from "./event-crypto";
import { MessageKeys } from "./message-keys";
import type { EncryptionCheck, LoadedTrustedKey, SealedPaths, SignatureCheck } from "../../../types/events/message-security.types";

/**
 * Checks every message a consumer takes, before its handler runs:
 *
 * - its signature, as `EVENT_SIGNATURE_CHECK` says: `off` skips it, `verify`
 *   rejects a wrong signature or an unknown key and lets unsigned messages
 *   through, `require` rejects anything not signed by a key of
 *   `EVENT_TRUSTED_KEYS_FILE` that may sign that type;
 * - its sealed fields: every value in the sealed format is opened in place
 *   with a key of `EVENT_ENCRYPTION_KEY_FILE`, and with
 *   `EVENT_ENCRYPTION_CHECK=require` a field the service expects sealed that
 *   came in clear rejects the message.
 *
 * A rejected message is acknowledged and logged, never retried: trying again
 * would not make it trustworthy.
 */
@Injectable()
export class MessageGuard {
    private readonly logger = new Logger(MessageGuard.name);

    private readonly signatureCheck: SignatureCheck;

    private readonly encryptionCheck: EncryptionCheck;

    private readonly signers = new WeakMap<EventMessage, LoadedTrustedKey>();

    public constructor(
        config: ConfigService,
        private readonly keys: MessageKeys,
    ) {
        this.signatureCheck = config.get<SignatureCheck>("EVENT_SIGNATURE_CHECK") ?? "off";
        this.encryptionCheck = config.get<EncryptionCheck>("EVENT_ENCRYPTION_CHECK") ?? "off";
    }

    /**
     * The middleware of a consumer.
     *
     * @param sealedPaths - The fields the service expects sealed, by message type.
     * @returns The middleware.
     */
    public middleware(sealedPaths: SealedPaths = {}): Middleware {
        return async (event, next) => {
            this.check(event, sealedPaths);
            await next();
        };
    }

    /**
     * The key that signed a message, when its signature was checked and held.
     *
     * @param event - A message the middleware let through.
     * @returns The key, or nothing when signatures are not checked or the message was unsigned.
     */
    public signerOf(event: EventMessage): LoadedTrustedKey | undefined {
        return this.signers.get(event);
    }

    /**
     * Checks a message and opens its sealed fields in place.
     *
     * @param event - The message.
     * @param sealedPaths - The fields the service expects sealed, by message type.
     * @throws IgnoredEventError When the message is rejected.
     */
    public check(event: EventMessage, sealedPaths: SealedPaths = {}): void {
        const type = event.type ?? "";

        if (this.signatureCheck !== "off") this.checkSignature(event, type);

        const expected = new Set(sealedPaths[type] ?? []);
        const opened = new Set<string>();

        try {
            MessageGuard.walk(event.payload, "", (value, path) => {
                if (!EventCrypto.isSealed(value)) return undefined;

                opened.add(path);

                return EventCrypto.open(value, this.keys.opening, `${type}\n${path}`);
            });
        } catch (error) {
            this.reject(event, `a sealed field could not be opened: ${error instanceof Error ? error.message : String(error)}`);
        }

        if (this.encryptionCheck === "require") {
            const clear = [...expected].filter((path) => !opened.has(path) && MessageGuard.at(event.payload, path) !== undefined);

            if (clear.length > 0) this.reject(event, `fields expected sealed came in clear: ${clear.join(", ")}`);
        }
    }

    private checkSignature(event: EventMessage, type: string): void {
        const headers = event.properties?.headers ?? {};
        const fingerprint = typeof headers["x-signature-key"] === "string" ? headers["x-signature-key"] : undefined;
        const signature = typeof headers["x-signature"] === "string" ? headers["x-signature"] : undefined;

        if (!fingerprint || !signature) {
            if (this.signatureCheck === "require") this.reject(event, "it is not signed");

            return;
        }

        const signer = this.keys.trusted.get(fingerprint);

        if (!signer) this.reject(event, `it is signed by an unknown key (${fingerprint})`);
        if (!EventCrypto.verify({ type, messageId: event.messageId, payload: event.payload }, signature, signer.key)) this.reject(event, `its signature by ${signer.name} does not hold`);
        if (signer.types.length > 0 && !signer.types.some((pattern) => (pattern.endsWith("*") ? type.startsWith(pattern.slice(0, -1)) : type === pattern))) {
            this.reject(event, `${signer.name} may not sign ${type}`);
        }

        this.signers.set(event, signer);
    }

    private reject(event: EventMessage, reason: string): never {
        this.logger.warn(`Rejected the message ${event.type ?? "(no type)"} ${event.messageId}: ${reason}`);

        throw new IgnoredEventError(`Rejected: ${reason}`);
    }

    private static walk(node: unknown, path: string, visit: (value: unknown, path: string) => string | undefined): void {
        if (Array.isArray(node)) {
            node.forEach((item, index) => {
                const replaced = visit(item, `${path}${path ? "." : ""}${index}`);

                if (replaced !== undefined) node[index] = replaced;
                else MessageGuard.walk(item, `${path}${path ? "." : ""}${index}`, visit);
            });

            return;
        }

        if (!node || typeof node !== "object") return;

        for (const [key, item] of Object.entries(node as Record<string, unknown>)) {
            const at = `${path}${path ? "." : ""}${key}`;
            const replaced = visit(item, at);

            if (replaced !== undefined) (node as Record<string, unknown>)[key] = replaced;
            else MessageGuard.walk(item, at, visit);
        }
    }

    private static at(node: unknown, path: string): unknown {
        return path.split(".").reduce<unknown>((value, key) => (value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined), node);
    }
}
