import { z } from "zod";

/**
 * A whole number of a query string, written in decimal digits only: `0x10`,
 * `1e2` or ` 5` are refused rather than read as numbers.
 *
 * @param min - The smallest value.
 * @param max - The largest value.
 * @returns The schema.
 */
const queryInteger = (min: number, max = Number.MAX_SAFE_INTEGER) => z.string().regex(/^\d{1,16}$/, "must be a whole number written in digits").transform(Number).pipe(z.number().int().min(min).max(max));

/** Query of a page of a list: by number (`page`, from 1) or by `cursor`, the `nextCursor` of the previous page. */
export const PageQuerySchema = z.object({
    page: queryInteger(1).optional(),
    limit: queryInteger(1, 200).default(50),
    cursor: z.string().max(512).optional(),
}).strict();
