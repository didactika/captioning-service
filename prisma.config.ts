import path from "node:path";
import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";
import DatabaseUrlUtils from "./src/shared/utils/database-url.utils";

/**
 * Reads the environment file, which Prisma stops doing as soon as there is a
 * config file.
 *
 * Every process of the service composes its connection string from the parts —
 * host, database, credentials — and the CLI has to compose the same one. Without
 * this it silently composes the default one instead, and a migration lands in a
 * database nobody asked for.
 *
 * Read by Node itself rather than by a library, since a dependency for one line
 * of a config file is a dependency in every deployment.
 */
function loadEnvironmentFile(): void {
    const file = path.join(process.cwd(), ".env");

    if (!existsSync(file)) return;

    process.loadEnvFile(file);
}

loadEnvironmentFile();
const databaseUrl = DatabaseUrlUtils.ensure();

export default defineConfig({
    schema: path.join("src", "database", "prisma"),
    migrations: {
        path: path.join("src", "database", "prisma", "migrations"),
    },
    datasource: {
        url: databaseUrl,
    },
});
