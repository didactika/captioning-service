import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import RequestUuids from "../../src/modules/captionings/request-uuids";

const MIGRATIONS = path.join(process.cwd(), "src", "database", "prisma", "migrations");
const MIGRATION = "20261217180000_language_records";
const CAPTIONING = "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11";
const SPEECHLESS = "6c1d0b63-8f2e-4d69-ae1b-3f7a0c2e1d4b";
const TRANSLATION = "17938d41-e758-4182-820d-b869657cb73d";
const FILE = "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e";

/**
 * The migration that turns tracks into language records, applied to a
 * database at the migration before it with rows written the old way: nothing
 * is lost, every language gets the uuid the service computes, and a captioning
 * completed with failures becomes a completed one with the reason in its history.
 */
describe("the migration of the language records", () => {
    const name = `captioning_migration_${randomBytes(4).toString("hex")}`;
    const admin = new URL(process.env.TEST_DATABASE_URL ?? "");
    let client: Client;

    const apply = async (folder: string): Promise<void> => {
        await client.query(readFileSync(path.join(MIGRATIONS, folder, "migration.sql"), "utf8"));
    };

    beforeAll(async () => {
        admin.pathname = "/postgres";

        const setup = new Client({ connectionString: admin.toString() });

        await setup.connect();
        await setup.query(`CREATE DATABASE "${name}"`);
        await setup.end();

        const url = new URL(admin.toString());

        url.pathname = `/${name}`;
        client = new Client({ connectionString: url.toString() });
        await client.connect();

        for (const folder of readdirSync(MIGRATIONS).filter((one) => /^\d{14}_/.test(one)).sort()) {
            if (folder >= MIGRATION) break;

            await apply(folder);
        }

        await client.query(`
            INSERT INTO "captioning"."captioning" ("uuid", "source", "owner", "file_uuid", "targets", "status", "history", "translation_uuid", "language", "finished_at", "updated_at")
            VALUES ($1, 'api', 'writer', $2, '["en", "fr"]', 'COMPLETED_WITH_FAILURES', '[{"status": "completed_with_failures", "at": "2026-12-11T09:02:31.400Z", "reason": "1 of 3 tracks failed"}]', $3, 'es', '2026-12-11T09:02:31.400Z', '2026-12-11T09:02:31.400Z'),
                   ($4, 'api', 'writer', $2, '[]', 'COMPLETED', '[]', NULL, NULL, '2026-12-10T09:00:00.000Z', '2026-12-10T09:00:00.000Z')`, [CAPTIONING, FILE, TRANSLATION, SPEECHLESS]);
        await client.query(`
            INSERT INTO "captioning"."track" ("captioning_uuid", "language", "kind", "status", "key", "failure", "stored_at")
            VALUES ($1, 'es', 'original', 'STORED', 'es-auto', NULL, '2026-12-11T09:02:18.300Z'),
                   ($1, 'en', 'translated', 'STORED', 'en-auto', NULL, '2026-12-11T09:02:31.000Z'),
                   ($1, 'fr', 'translated', 'FAILED', NULL, '{"stage": "translation", "reason_code": "translation_pair_unsupported", "message": "No route.", "retryable": false, "cause": "track"}', NULL)`, [CAPTIONING]);

        await apply(MIGRATION);
    });

    afterAll(async () => {
        await client?.end();

        const drop = new Client({ connectionString: admin.toString() });

        await drop.connect();
        await drop.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
        await drop.end();
    });

    it("gives every existing language the uuid the service computes, a history and its translation", async () => {
        const { rows } = await client.query<{ language: string; uuid: string; history: { status: string; at: string; reason: string }[]; attempts: number; translation_uuid: string | null }>(`SELECT "language", "uuid"::text, "history", "attempts", "translation_uuid"::text FROM "captioning"."track" ORDER BY "language"`);

        expect(rows.map((row) => [row.language, row.uuid, row.attempts, row.translation_uuid])).toEqual([
            ["en", RequestUuids.language(CAPTIONING, "en"), 1, TRANSLATION],
            ["es", RequestUuids.language(CAPTIONING, "es"), 1, null],
            ["fr", RequestUuids.language(CAPTIONING, "fr"), 1, TRANSLATION],
        ]);
        expect(rows.map((row) => row.history)).toEqual([
            [{ status: "stored", at: "2026-12-11T09:02:31.000Z", reason: "recorded before the languages kept a history" }],
            [{ status: "stored", at: "2026-12-11T09:02:18.300Z", reason: "recorded before the languages kept a history" }],
            [{ status: "failed", at: "2026-12-11T09:02:31.400Z", reason: "recorded before the languages kept a history" }],
        ]);
    });

    it("moves the captionings completed with failures to completed, keeping the value and their history", async () => {
        const { rows } = await client.query<{ uuid: string; status: string; history: { status: string; reason?: string }[] }>(`SELECT "uuid"::text, "status"::text, "history" FROM "captioning"."captioning" ORDER BY "uuid"`);
        const values = await client.query<{ value: string }>(`SELECT unnest(enum_range(NULL::"captioning"."CaptioningStatus"))::text AS "value"`);

        expect(rows.map((row) => [row.uuid, row.status])).toEqual([[CAPTIONING, "COMPLETED"], [SPEECHLESS, "COMPLETED"]]);
        expect(rows[0]!.history.map((step) => step.status)).toEqual(["completed_with_failures", "completed"]);
        expect(rows[0]!.history.at(-1)!.reason).toContain("completed_with_failures is no longer used");
        expect(rows[1]!.history).toEqual([]);
        expect(values.rows.map((row) => row.value)).toContain("COMPLETED_WITH_FAILURES");
    });

    it("leaves no helper behind and adds the indexes of the new filters", async () => {
        const functions = await client.query(`SELECT 1 FROM pg_proc WHERE proname LIKE 'migration_%'`);
        const indexes = await client.query<{ indexname: string }>(`SELECT "indexname" FROM pg_indexes WHERE schemaname = 'captioning' ORDER BY 1`);

        expect(functions.rowCount).toBe(0);
        expect(indexes.rows.map((row) => row.indexname)).toEqual(expect.arrayContaining(["track_uuid_key", "track_translation_uuid_idx", "track_status_language_captioning_uuid_idx", "captioning_targets_idx", "captioning_reference_prefix_idx"]));
    });
});
