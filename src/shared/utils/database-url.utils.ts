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
     * The options of the `pg` pool behind `@prisma/adapter-pg`.
     *
     * `pg` ignores the `connection_limit` and `pool_timeout` of the connection
     * string, which only Prisma's own engines read; the pool would otherwise
     * keep its defaults (10 connections, waiting for one forever). The values
     * come from `DB_CONNECTION_LIMIT` and `DB_POOL_TIMEOUT` (seconds, 0 = no
     * limit), then from the parameters of the connection string, then from the
     * defaults.
     *
     * @param connectionString - The connection string the pool uses.
     * @returns `max` and `connectionTimeoutMillis` for the pool.
     */
    public static poolOptions(connectionString: string): { max: number; connectionTimeoutMillis: number } {
        const parameters = DatabaseUrlUtils.parameters(connectionString);
        const limit = DatabaseUrlUtils.wholeNumber(process.env.DB_CONNECTION_LIMIT ?? parameters.get("connection_limit"), 1) ?? Number(this.DEFAULT_CONNECTION_LIMIT);
        const timeout = DatabaseUrlUtils.wholeNumber(process.env.DB_POOL_TIMEOUT ?? parameters.get("pool_timeout"), 0) ?? Number(this.DEFAULT_POOL_TIMEOUT);

        return { max: limit, connectionTimeoutMillis: timeout * 1000 };
    }

    /**
     * The query parameters of a connection string.
     *
     * @param connectionString - The connection string.
     * @returns Its parameters; none when it cannot be read as an address.
     */
    private static parameters(connectionString: string): URLSearchParams {
        try {
            return new URL(connectionString).searchParams;
        } catch {
            return new URLSearchParams();
        }
    }

    /**
     * Reads a whole number not below a minimum.
     *
     * @param value - The text, if any.
     * @param min - The smallest value accepted.
     * @returns The number, or null when there is no usable one.
     */
    private static wholeNumber(value: string | null | undefined, min: number): number | null {
        if (value === null || value === undefined || value.trim() === "") return null;

        const parsed = Number(value);

        return Number.isInteger(parsed) && parsed >= min ? parsed : null;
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
}
