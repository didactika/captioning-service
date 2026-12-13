import {
    createCipheriv,
    createDecipheriv,
    createHash,
    createPrivateKey,
    createPublicKey,
    diffieHellman,
    generateKeyPairSync,
    hkdfSync,
    randomBytes,
    sign,
    verify,
    type KeyObject,
} from "node:crypto";
import CanonicalJson from "./canonical-json";
import type { SignedContent } from "../../../types/events/message-security.types";

const SEALED_PREFIX = "sealed:v1:";
const KDF_INFO = Buffer.from("event-field-v1");

/**
 * The cryptography of the messages, with the primitives of Node alone:
 *
 * - signatures are Ed25519 over the canonical JSON of the type, the message id
 *   and the body;
 * - a sealed field is `sealed:v1:<key fingerprint>:<data>`, where the data is
 *   a fresh X25519 public key, a 12-byte nonce, the 16-byte tag and the text
 *   encrypted with AES-256-GCM under a key derived with HKDF-SHA256 from the
 *   X25519 agreement with the receiver; the message type and the path of the
 *   field are bound to it as associated data, so a sealed value cannot be
 *   moved to another message or field;
 * - a key is named by its fingerprint: the first 16 bytes of the SHA-256 of
 *   its raw public key, in hexadecimal.
 */
export default class EventCrypto {
    /**
     * Whether a value is a sealed field.
     *
     * @param value - Anything.
     * @returns True for a string in the sealed format.
     */
    public static isSealed(value: unknown): value is string {
        return typeof value === "string" && value.startsWith(SEALED_PREFIX);
    }

    /**
     * The fingerprint of a key.
     *
     * @param key - A public or private Ed25519 or X25519 key.
     * @returns 32 hexadecimal characters.
     */
    public static fingerprint(key: KeyObject): string {
        return createHash("sha256").update(EventCrypto.raw(key.type === "private" ? createPublicKey(key) : key)).digest("hex").slice(0, 32);
    }

    /**
     * Signs a message.
     *
     * @param content - Its type, id and body.
     * @param privateKey - An Ed25519 private key.
     * @returns The signature, in base64url.
     */
    public static sign(content: SignedContent, privateKey: KeyObject): string {
        return sign(null, EventCrypto.signedBytes(content), privateKey).toString("base64url");
    }

    /**
     * Checks the signature of a message.
     *
     * @param content - Its type, id and body.
     * @param signature - The signature, in base64url.
     * @param publicKey - The Ed25519 public key of the signer.
     * @returns Whether it holds.
     */
    public static verify(content: SignedContent, signature: string, publicKey: KeyObject): boolean {
        try {
            return verify(null, EventCrypto.signedBytes(content), publicKey, Buffer.from(signature, "base64url"));
        } catch {
            return false;
        }
    }

    /**
     * Seals a text for a receiver.
     *
     * @param text - The text.
     * @param publicKey - The X25519 public key of the receiver.
     * @param context - The message type and the path of the field.
     * @returns The sealed value.
     */
    public static seal(text: string, publicKey: KeyObject, context: string): string {
        const ephemeral = generateKeyPairSync("x25519");
        const ephemeralRaw = EventCrypto.raw(ephemeral.publicKey);
        const key = EventCrypto.derive(diffieHellman({ privateKey: ephemeral.privateKey, publicKey }), ephemeralRaw, EventCrypto.raw(publicKey));
        const nonce = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", key, nonce).setAAD(Buffer.from(context));
        const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);

        return `${SEALED_PREFIX}${EventCrypto.fingerprint(publicKey)}:${Buffer.concat([ephemeralRaw, nonce, cipher.getAuthTag(), encrypted]).toString("base64url")}`;
    }

    /**
     * Opens a sealed value.
     *
     * @param sealed - The sealed value.
     * @param privateKeys - The X25519 private keys of the receiver, by fingerprint.
     * @param context - The message type and the path of the field.
     * @returns The text.
     * @throws Error When no key fits or the value was altered.
     */
    public static open(sealed: string, privateKeys: ReadonlyMap<string, KeyObject>, context: string): string {
        const [fingerprint, data] = sealed.slice(SEALED_PREFIX.length).split(":");
        const privateKey = fingerprint ? privateKeys.get(fingerprint) : undefined;

        if (!privateKey || !data) throw new Error(`sealed for a key this service does not hold (${fingerprint ?? "none"})`);

        const bytes = Buffer.from(data, "base64url");

        if (bytes.length < 60) throw new Error("the sealed value is truncated");

        const ephemeralRaw = bytes.subarray(0, 32);
        const ephemeral = createPublicKey({ key: { kty: "OKP", crv: "X25519", x: ephemeralRaw.toString("base64url") }, format: "jwk" });
        const key = EventCrypto.derive(diffieHellman({ privateKey, publicKey: ephemeral }), ephemeralRaw, EventCrypto.raw(createPublicKey(privateKey)));
        const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(32, 44)).setAAD(Buffer.from(context));

        decipher.setAuthTag(bytes.subarray(44, 60));

        return Buffer.concat([decipher.update(bytes.subarray(60)), decipher.final()]).toString("utf8");
    }

    /**
     * Reads a private key in PEM.
     *
     * @param pem - The text.
     * @param type - The kind of key expected.
     * @returns The key.
     * @throws Error When it is not a key of that kind.
     */
    public static privateKey(pem: string, type: "ed25519" | "x25519"): KeyObject {
        const key = createPrivateKey(pem);

        if (key.asymmetricKeyType !== type) throw new Error(`expected an ${type} private key, found ${key.asymmetricKeyType ?? "another kind"}`);

        return key;
    }

    /**
     * Reads a public key in PEM.
     *
     * @param pem - The text.
     * @param type - The kind of key expected.
     * @returns The key.
     * @throws Error When it is not a key of that kind.
     */
    public static publicKey(pem: string, type: "ed25519" | "x25519"): KeyObject {
        const key = createPublicKey(pem);

        if (key.asymmetricKeyType !== type) throw new Error(`expected an ${type} public key, found ${key.asymmetricKeyType ?? "another kind"}`);

        return key;
    }

    private static signedBytes(content: SignedContent): Buffer {
        return Buffer.from(CanonicalJson.stringify({ type: content.type, message_id: content.messageId, payload: content.payload }));
    }

    private static derive(shared: Buffer, ephemeralRaw: Buffer, receiverRaw: Buffer): Buffer {
        return Buffer.from(hkdfSync("sha256", shared, Buffer.concat([ephemeralRaw, receiverRaw]), KDF_INFO, 32));
    }

    private static raw(publicKey: KeyObject): Buffer {
        return Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url");
    }
}
