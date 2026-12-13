import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Fingerprints and tokens.
 */
export default class HashUtils {
    /**
     * The SHA-256 of some content, in lowercase hexadecimal.
     *
     * @param content - The content.
     * @returns The fingerprint.
     */
    public static sha256(content: string | Buffer): string {
        return createHash("sha256").update(content).digest("hex");
    }

    /**
     * A random token with 256 bits of entropy, safe in an address.
     *
     * @returns The token.
     */
    public static token(): string {
        return randomBytes(32).toString("base64url");
    }

    /**
     * Compares two strings in constant time.
     *
     * @param one - The first one.
     * @param other - The second one.
     * @returns Whether they are equal.
     */
    public static same(one: string, other: string): boolean {
        const left = Buffer.from(one);
        const right = Buffer.from(other);

        return left.length === right.length && timingSafeEqual(left, right);
    }
}
