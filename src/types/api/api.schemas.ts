import { z } from "zod";

/** Query of a page of a list: by number (`page`, from 1) or by `cursor`, the `nextCursor` of the previous page. */
export const PageQuerySchema = z.object({
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    cursor: z.string().max(512).optional(),
}).strict();
