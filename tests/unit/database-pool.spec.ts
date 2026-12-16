import { afterEach, describe, expect, it } from "vitest";
import DatabaseUrlUtils from "../../src/shared/utils/database-url.utils";

describe("the connection pool", () => {
    afterEach(() => {
        delete process.env.DB_CONNECTION_LIMIT;
        delete process.env.DB_POOL_TIMEOUT;
    });

    it("takes its size and its wait from the connection string, which pg alone ignores", () => {
        expect(DatabaseUrlUtils.poolOptions("postgresql://user:secret@db.example.org:5432/service?connection_limit=24&pool_timeout=5")).toMatchObject({ max: 24, connectionTimeoutMillis: 5000 });
    });

    it("prefers DB_CONNECTION_LIMIT and DB_POOL_TIMEOUT to the address", () => {
        process.env.DB_CONNECTION_LIMIT = "3";
        process.env.DB_POOL_TIMEOUT = "7";

        expect(DatabaseUrlUtils.poolOptions("postgresql://user:secret@db.example.org:5432/service?connection_limit=24&pool_timeout=5")).toMatchObject({ max: 3, connectionTimeoutMillis: 7000 });
    });

    it("opens ten connections and waits twenty seconds for one when nothing says otherwise", () => {
        expect(DatabaseUrlUtils.poolOptions("postgresql://user:secret@db.example.org:5432/service")).toMatchObject({ max: 10, connectionTimeoutMillis: 20_000 });
    });

    it("turns the JIT compiler off on every connection, except behind PgBouncer or when the address sets options of its own", () => {
        expect(DatabaseUrlUtils.poolOptions("postgresql://user:secret@db.example.org:5432/service").options).toBe("-c jit=off");
        expect(DatabaseUrlUtils.poolOptions("postgresql://user:secret@db.example.org:5432/service?pgbouncer=true").options).toBeUndefined();
        expect(DatabaseUrlUtils.poolOptions("postgresql://user:secret@db.example.org:5432/service?options=-c%20work_mem%3D8MB").options).toBeUndefined();
    });
});
