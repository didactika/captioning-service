import { ProblemError } from "../http/problem.error";

/**
 * Opaque page cursors: the position of the last item of a page, written as
 * base64url JSON. A client passes it back untouched.
 */
export default class CursorUtils {
    /**
     * Writes a cursor.
     *
     * @param position - The position to resume from.
     * @returns The cursor.
     */
    public static encode(position: Record<string, string>): string {
        return Buffer.from(JSON.stringify(position), "utf8").toString("base64url");
    }

    /**
     * Reads a cursor.
     *
     * @param cursor - The cursor a client sent back.
     * @param keys - The keys the position must have.
     * @returns The position.
     * @throws ProblemError when the cursor was not written by this service.
     */
    public static decode<K extends string>(cursor: string, keys: readonly K[]): Record<K, string> {
        let value: Record<string, unknown> | null = null;

        try {
            value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as Record<string, unknown>;
        } catch {
            value = null;
        }

        if (value && keys.every((key) => typeof value[key] === "string")) return value as Record<K, string>;

        throw ProblemError.invalid("cursor is not valid.");
    }
}
