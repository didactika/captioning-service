import type { z } from "zod";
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
     * Reads a cursor. Its position is checked against the shape the list
     * writes, values included, so that a cursor that was not written by this
     * service is refused instead of reaching the database.
     *
     * @param cursor - The cursor a client sent back.
     * @param schema - The shape of the position.
     * @returns The position.
     * @throws ProblemError when the cursor was not written by this service.
     */
    public static decode<T>(cursor: string, schema: z.ZodType<T>): T {
        let value: unknown;

        try {
            value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
        } catch {
            value = null;
        }

        const position = schema.safeParse(value);

        if (position.success) return position.data;

        throw ProblemError.invalid("cursor is not valid.");
    }
}
