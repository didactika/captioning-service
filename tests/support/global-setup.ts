import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";

/**
 * Creates a database of its own for this run, applies the migrations, and removes
 * it at the end. Nothing is shared between runs.
 *
 * `TEST_DATABASE_ADMIN_URL` names the server; the containers of
 * `tests/compose.yaml` are used when it is not set.
 *
 * @returns The teardown.
 */
export default async function setup(): Promise<() => Promise<void>> {
    const admin = process.env.TEST_DATABASE_ADMIN_URL ?? "postgresql://postgres:postgres@127.0.0.1:58532/postgres";
    const name = `captioning_test_${randomBytes(4).toString("hex")}`;
    const url = new URL(admin);
    const client = new Client({ connectionString: admin });

    await client.connect();
    await client.query(`CREATE DATABASE "${name}"`);
    await client.end();

    url.pathname = `/${name}`;

    const directory = mkdtempSync(path.join(tmpdir(), "captioning-service-tests-"));

    process.env.TEST_DATABASE_URL = url.toString();
    process.env.TEST_DIRECTORY = directory;

    execFileSync(process.execPath, [createRequire(path.join(process.cwd(), "package.json")).resolve("prisma/build/index.js"), "migrate", "deploy"], {
        env: { ...process.env, DATABASE_URL: url.toString() },
        stdio: "pipe",
    });

    return async () => {
        const drop = new Client({ connectionString: admin });

        await drop.connect();
        await drop.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
        await drop.end();
        rmSync(directory, { recursive: true, force: true });
    };
}
