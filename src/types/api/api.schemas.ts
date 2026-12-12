import { z } from "zod";

/** Query of a plain page. */
export const PageQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    cursor: z.string().max(512).optional(),
}).strict();
