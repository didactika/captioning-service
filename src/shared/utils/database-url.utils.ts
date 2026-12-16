import type { PoolConfig } from "pg";

/**
 * Builds the connection string Prisma reads from the parts the deployment sets.
 *
 * Every environment of a service configures host, database and credentials
 * separately, and a URL assembled by hand in each of them is a URL that
 * eventually differs between them.
 */
export default class DatabaseUrlUtils {
    /** Connections a single process may hold, unless the environment says otherwise. */
    private static readonly DEFAULT_CONNECTION_LIMIT = "10";

    /** Seconds a query waits for a free connection, unless the environment says otherwise. */
    private static readonly DEFAULT_POOL_TIMEOUT = "20";

    /** The database this service owns on the shared instance. */
    private static readonly DEFAULT_NAME = "captioning";

    /**
     * Puts `DATABASE_URL` in the environment, unless it is already there.
     *
     * Called before anything reads the environment: by the Prisma config so the
     * CLI can migrate, and by the configuration module so the client can
     * connect.
     *
     * @returns The connection string now in the environment.
     */
    public static ensure(): string {
        if (process.env.DATABASE_URL) return process.env.DATABASE_URL;

        process.env.DATABASE_URL = this.build();

        return process.env.DATABASE_URL;
    }

    /**
     * Assembles the connection string from the parts.
     *
     * DB_HOST here can be a transaction-mode PgBouncer rather than Postgres
     * itself, and there is no reliable way to detect that from this side of the
     * wire. Left unset, Prisma names and reuses a server-side prepared
     * statement per query shape; a transaction-mode pooler hands the next
     * transaction a different backend that has never seen that name, so every
     * query is parsed and planned again rather than executing a cached plan.
     * See
     * https://www.prisma.io/docs/orm/prisma-client/setup-and-configuration/databases-connections#pgbouncer
     *
     * @returns The connection string.
     */
    private static build(): string {
        const host = process.env.DB_HOST ?? "localhost";
        const port = process.env.DB_PORT ?? "5432";
        const name = process.env.DB_NAME ?? this.DEFAULT_NAME;
        const user = process.env.DB_USERNAME ?? "postgres";
        const password = encodeURIComponent(process.env.DB_PASSWORD ?? "postgres");

        const parameters = new URLSearchParams({
            connection_limit: process.env.DB_CONNECTION_LIMIT ?? this.DEFAULT_CONNECTION_LIMIT,
            pool_timeout: process.env.DB_POOL_TIMEOUT ?? this.DEFAULT_POOL_TIMEOUT,
        });

        if (process.env.DB_PGBOUNCER === "true") parameters.set("pgbouncer", "true");

        return `postgresql://${user}:${password}@${host}:${port}/${name}?${parameters.toString()}`;
    }

    /**
     * The settings of the connection pool of a process, given to it beside the
     * connection string.
     *
     * The pool is `pg`'s, behind the Prisma driver adapter, and `pg` does not
     * read `connection_limit` nor `pool_timeout`: left to itself it opens ten
     * connections whatever the address says and lets a query wait for one for
     * ever. The size and the wait are `DB_CONNECTION_LIMIT` and
     * `DB_POOL_TIMEOUT` (seconds), or `connection_limit` and `pool_timeout`
     * of the address, as in the other services.
     *
     * Every connection also starts with `jit=off`. The statements of this
     * service are short and run thousands of times; the planner adds up the
     * cost of the subqueries of a claim as if each ran once per row, and past
     * `jit_above_cost` PostgreSQL compiles the statement before running it,
     * every time: measured, a claim of 13 ms spent 450 ms compiling. Not set
     * behind a PgBouncer in transaction mode, which refuses startup options
     * (there, `ALTER ROLE ... SET jit = off`), nor when the address already
     * names `options` of its own.
     *
     * @param connectionString - The connection string of the process.
     * @returns The size, the wait and the startup options of its pool.
     */
    public static poolOptions(connectionString: string): Pick<PoolConfig, "max" | "connectionTimeoutMillis" | "options"> {
        const parameters = DatabaseUrlUtils.parameters(connectionString);
        const limit = DatabaseUrlUtils.wholeNumber(process.env.DB_CONNECTION_LIMIT ?? parameters.get("connection_limit"), 1) ?? Number(this.DEFAULT_CONNECTION_LIMIT);
        const timeout = DatabaseUrlUtils.wholeNumber(process.env.DB_POOL_TIMEOUT ?? parameters.get("pool_timeout"), 0) ?? Number(this.DEFAULT_POOL_TIMEOUT);
        const pooled = parameters.get("pgbouncer") === "true" || process.env.DB_PGBOUNCER === "true";

        return { max: limit, connectionTimeoutMillis: timeout * 1000, ...(pooled || parameters.has("options") ? {} : { options: "-c jit=off" }) };
    }

    /**
     * The query parameters of a connection string.
     *
     * @param connectionString - The connection string.
     * @returns Its parameters; none when it is not a URL.
     */
    private static parameters(connectionString: string): URLSearchParams {
        try {
            return new URL(connectionString).searchParams;
        } catch {
            return new URLSearchParams();
        }
    }

    /**
     * A whole number read from the environment or the address.
     *
     * @param value - The text.
     * @param min - The least value accepted.
     * @returns The number, or null when it is missing or not acceptable.
     */
    private static wholeNumber(value: string | null | undefined, min: number): number | null {
        if (value === null || value === undefined || value.trim() === "") return null;

        const parsed = Number(value);

        return Number.isInteger(parsed) && parsed >= min ? parsed : null;
    }
}
