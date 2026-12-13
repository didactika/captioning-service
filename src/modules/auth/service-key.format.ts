/**
 * The written form of a service key: `svk_<id>.<secret>`.
 *
 * The id says which entry of the keys file to check, so a key costs one hash
 * check and not one per entry; the secret is 32 random bytes in base64url and is
 * only ever stored as an Argon2id fingerprint.
 */
export default class ServiceKeyFormat {
    public static readonly PREFIX = "svk_";

    /**
     * Writes a key.
     *
     * @param id - The id of the key.
     * @param secret - Its secret part.
     * @returns The key.
     */
    public static write(id: string, secret: string): string {
        return `${ServiceKeyFormat.PREFIX}${id}.${secret}`;
    }

    /**
     * Reads a key.
     *
     * @param value - What the client sent.
     * @returns The id and the secret, or null when it is not a service key.
     */
    public static read(value: string): { id: string; secret: string } | null {
        const match = /^svk_([A-Za-z0-9][A-Za-z0-9_-]{0,63})\.([A-Za-z0-9_-]{32,128})$/.exec(value);

        return match ? { id: match[1]!, secret: match[2]! } : null;
    }
}
