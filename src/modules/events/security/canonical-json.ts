/**
 * JSON with its object keys sorted and no spaces, so that the same value gives
 * the same bytes however it was stored: PostgreSQL `jsonb` reorders the keys of
 * the outbox, and a signature must survive that.
 */
export default class CanonicalJson {
    /**
     * Writes a value.
     *
     * @param value - Anything JSON can hold.
     * @returns The canonical text.
     */
    public static stringify(value: unknown): string {
        if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
        if (Array.isArray(value)) return `[${value.map((item) => CanonicalJson.stringify(item === undefined ? null : item)).join(",")}]`;

        const entries = Object.entries(value as Record<string, unknown>)
            .filter(([, item]) => item !== undefined)
            .sort(([one], [other]) => (one < other ? -1 : one > other ? 1 : 0));

        return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${CanonicalJson.stringify(item)}`).join(",")}}`;
    }
}
