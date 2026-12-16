import { z } from "zod";
import DatabaseUrlUtils from "../../shared/utils/database-url.utils";
import EnvironmentValues from "./environment-values";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * The database every process uses: a full `DATABASE_URL`, or its parts
 * (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USERNAME`, `DB_PASSWORD`), from which the
 * address is composed. `DB_CONNECTION_LIMIT` and `DB_POOL_TIMEOUT` (seconds)
 * size the connection pool of each process.
 */
export const DatabaseEnvironmentSchema: EnvironmentSection = {
    shape: {
        DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must be a PostgreSQL address"),
        DB_CONNECTION_LIMIT: EnvironmentValues.integer(10, 1),
        DB_POOL_TIMEOUT: EnvironmentValues.integer(20, 0),
        DB_TRANSACTION_MAX_WAIT_MS: EnvironmentValues.integer(30_000, 1),
        DB_TRANSACTION_TIMEOUT_MS: EnvironmentValues.integer(300_000, 1),
    },
    derive: (given) => ({ DATABASE_URL: typeof given.DATABASE_URL === "string" ? given.DATABASE_URL : DatabaseUrlUtils.ensure() }),
};
