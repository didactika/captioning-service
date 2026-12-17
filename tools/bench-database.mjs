/**
 * Seeds a database of its own with a production-sized history and times every
 * hot statement of the service with EXPLAIN (ANALYZE, BUFFERS): the claims of
 * the queue, the sweeper, the lists of the API, the outbox and inbox of the
 * bus, the mirror of the files and the retention.
 *
 * It empties the tables of the database it is given, so it refuses any database
 * whose name does not contain "bench". Run the migrations on it first.
 *
 *   BENCH_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/captioning_bench \
 *   BENCH_CAPTIONINGS=20000 node tools/bench-database.mjs
 *
 * Every statement runs without the JIT compiler, as the service runs them;
 * BENCH_JIT=on times them with it. BENCH_RUNS (default 5) is how many times each statement is timed; the median
 * is printed. BENCH_SEED=false times the statements on what is already there.
 */
import pg from "pg";

const url = process.env.BENCH_DATABASE_URL ?? "";
const size = Number(process.env.BENCH_CAPTIONINGS ?? 2000);
const runs = Number(process.env.BENCH_RUNS ?? 5);
const seed = process.env.BENCH_SEED !== "false";

if (!/bench/.test(new URL(url || "postgresql://x/none").pathname)) {
    console.error("BENCH_DATABASE_URL must name a database whose name contains \"bench\": the tool empties it.");
    process.exit(1);
}

const client = new pg.Client({ connectionString: url, ...(process.env.BENCH_JIT === "on" ? {} : { options: "-c jit=off" }) });

await client.connect();

const ACTIVE = "'WAITING','TRANSCRIPTION_REQUESTED','TRANSCRIBING','TRANSCRIBED','TRANSLATION_REQUESTED','TRANSLATING','PUBLISHING','NEEDS_REVIEW'";
const content = "WEBVTT\n\n" + "00:00:01.000 --> 00:00:04.000\nA line of a caption of a lesson, as long as most are.\n\n".repeat(80);

if (seed) {
    const started = Date.now();

    await client.query(`TRUNCATE "captioning"."captioning", "captioning"."captioning_tombstone", "operations"."process_queue", "operations"."service_call",
        "operations"."audit_log", "operations"."deleted_record", "mirror_file_manager"."file",
        "resilientmq"."outbox_events", "resilientmq"."inbox_events", "resilientmq"."metric_events" CASCADE`);
    await client.query("SET session_replication_role = replica");
    await client.query(`
        INSERT INTO "captioning"."captioning" ("uuid", "reference", "priority", "source", "owner", "file_uuid", "library_provider", "library_external_id",
            "file_name", "language", "targets", "status", "history", "transcription_uuid", "translation_uuid", "translation_done", "started_at", "finished_at",
            "waiting_on", "deadline_at", "last_progress_at", "grants", "created_at", "updated_at")
        SELECT md5('captioning' || i)::uuid,
               CASE WHEN i % 3 = 0 THEN 'lesson-' || i END,
               (ARRAY['normal','normal','normal','high','low'])[1 + i % 5]::"captioning"."CaptioningPriority",
               (ARRAY['event','order','api'])[1 + i % 3]::"captioning"."CaptioningSource",
               (ARRAY['file-manager','order','client-' || (i % 7)])[1 + i % 3],
               md5('file' || i)::uuid, 'bunny', '100001', 'Lesson ' || i || '.mp4', 'es', '["en","fr"]',
               s.status::"captioning"."CaptioningStatus",
               '[{"at":"2026-11-01T10:00:00.000Z","status":"waiting"},{"at":"2026-11-01T10:00:01.000Z","status":"transcription_requested"},{"at":"2026-11-01T10:03:00.000Z","status":"transcribing"},{"at":"2026-11-01T10:09:00.000Z","status":"transcribed"},{"at":"2026-11-01T10:09:01.000Z","status":"translation_requested"},{"at":"2026-11-01T10:12:00.000Z","status":"publishing"},{"at":"2026-11-01T10:12:05.000Z","status":"completed"}]',
               md5('transcription' || i)::uuid, md5('translation' || i)::uuid, s.status = 'COMPLETED',
               s.created + interval '1 second', CASE WHEN s.final THEN s.created + interval '15 minutes' END,
               CASE WHEN s.final THEN 'none' ELSE 'transcription.queue' END,
               CASE WHEN s.final THEN NULL WHEN i % 50 = 0 THEN now() - interval '1 minute' ELSE now() + interval '6 hours' END,
               s.created + interval '10 minutes', jsonb_build_array(md5('grant' || i)::uuid), s.created, s.created + interval '15 minutes'
        FROM generate_series(1, $1::int) AS i,
             LATERAL (SELECT CASE WHEN i % 10 = 0 THEN (ARRAY['WAITING','TRANSCRIPTION_REQUESTED','TRANSCRIBING','TRANSLATING','PUBLISHING'])[1 + (i / 10) % 5]
                                  WHEN i % 20 = 1 THEN 'FAILED' ELSE 'COMPLETED' END AS status,
                             now() - ((($1::int - i) * 60.0 / $1::int) || ' days')::interval AS created) AS s0,
             LATERAL (SELECT s0.status, s0.created, s0.status NOT IN (${ACTIVE}) AS final) AS s`, [size]);
    await client.query(`
        INSERT INTO "captioning"."track" ("captioning_uuid", "language", "uuid", "kind", "status", "content", "sha256", "model", "key", "stored_at", "store_attempts")
        SELECT c."uuid", l.language, md5(c."uuid"::text || ':language:' || l.language)::uuid, l.kind::"captioning"."TrackKind",
               CASE WHEN c."status" = 'COMPLETED' THEN 'STORED' ELSE 'PENDING' END::"captioning"."TrackStatus",
               CASE WHEN c."status" = 'COMPLETED' THEN $1 END, CASE WHEN c."status" = 'COMPLETED' THEN repeat('a', 64) END, 'primary', l.language || '-auto', c."finished_at", 1
        FROM "captioning"."captioning" c
        CROSS JOIN (VALUES ('es', 'original'), ('en', 'translated'), ('fr', 'translated')) AS l(language, kind)`, [content]);
    await client.query(`
        INSERT INTO "captioning"."result_part" ("captioning_uuid", "origin", "index", "count", "payload")
        SELECT c."uuid", 'transcription', p, 3, '{"segments":[]}'
        FROM "captioning"."captioning" c CROSS JOIN generate_series(0, 1) AS p
        WHERE c."status" = 'TRANSCRIBING'`);
    await client.query(`
        INSERT INTO "operations"."process_queue" ("type", "status", "details", "priority", "attempts", "dedupe_key", "available_at", "created_at", "updated_at")
        SELECT t.type::"operations"."ProcessType", 'COMPLETED', jsonb_build_object('captioningUuid', c."uuid"), 100, 1, NULL, c."created_at", c."created_at", c."created_at" + interval '15 minutes'
        FROM "captioning"."captioning" c
        CROSS JOIN (VALUES ('CAPTIONING_START'), ('MEDIA_PROVISION'), ('TRANSCRIPT_READY'), ('TRANSLATION_READY'), ('TRANSLATION_READY'), ('TRACK_PUBLICATION'), ('TRACK_PUBLICATION'), ('TRACK_PUBLICATION')) AS t(type)
        WHERE c."status" NOT IN (${ACTIVE})`);
    await client.query(`
        INSERT INTO "operations"."process_queue" ("type", "status", "details", "priority", "attempts", "dedupe_key", "available_at", "created_at", "updated_at")
        SELECT CASE c."status" WHEN 'WAITING' THEN 'CAPTIONING_START' WHEN 'PUBLISHING' THEN 'TRACK_PUBLICATION' WHEN 'TRANSLATING' THEN 'TRANSLATION_POLL' ELSE 'TRANSCRIPTION_POLL' END::"operations"."ProcessType",
               'PENDING', jsonb_build_object('captioningUuid', c."uuid"), CASE c."priority" WHEN 'high' THEN 50 WHEN 'low' THEN 150 ELSE 100 END, 0,
               c."status" || '|' || c."uuid", now() + ((row_number() OVER ()) % 600 - 300) * interval '1 second', c."created_at", c."created_at"
        FROM "captioning"."captioning" c WHERE c."status" IN (${ACTIVE})`);
    await client.query(`
        INSERT INTO "resilientmq"."outbox_events" ("id", "namespace", "messageId", "type", "payloadJson", "routingKey", "propertiesJson", "status", "attempt", "publishedAt", "createdAt", "updatedAt")
        SELECT md5('out' || i), 'captioning', md5('out-message' || i)::uuid::text, 'captioning.captioning_completed', '{"captioning":{"uuid":"0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e"}}', 'captioning.captioning_completed', '{}',
               CASE WHEN i % 100 = 0 THEN 'PENDING_PUBLICATION' WHEN i % 997 = 0 THEN 'UNDELIVERED' ELSE 'PUBLISHED' END, 1, now(),
               now() - ((i % 14400) || ' minutes')::interval, now()
        FROM generate_series(1, $1::int * 6) AS i`, [size]);
    await client.query(`
        INSERT INTO "resilientmq"."inbox_events" ("id", "namespace", "serviceId", "messageId", "type", "payloadJson", "routingKey", "status", "attempt", "completedAt", "createdAt", "updatedAt")
        SELECT md5('in' || i), 'captioning', 'subscriber', md5('in-message' || i)::uuid::text, 'transcription.transcription_completed', '{"request":{"uuid":"0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e"}}', 'transcription.transcription_completed',
               CASE WHEN i % 500 = 0 THEN 'ERROR' ELSE 'DONE' END, 1, now(), now() - ((i % 14400) || ' minutes')::interval, now()
        FROM generate_series(1, $1::int * 8) AS i`, [size]);
    await client.query(`
        INSERT INTO "resilientmq"."metric_events" ("id", "namespace", "name", "timestamp", "messageId", "durationMs", "createdAt")
        SELECT md5('metric' || i), 'captioning', (ARRAY['publish.confirmed','outbox.claimed','consume.processed','consume.received'])[1 + i % 4],
               now() - ((i % 57600) || ' minutes')::interval, md5('m' || i), 3, now() - ((i % 57600) || ' minutes')::interval
        FROM generate_series(1, $1::int * 20) AS i`, [size]);
    await client.query(`
        INSERT INTO "mirror_file_manager"."file" ("external_id", "status", "last_event_fired_at", "last_event_uuid", "created_at", "updated_at")
        SELECT md5('file' || i)::uuid, 'available', now() - interval '1 day', md5('fe' || i)::uuid, now(), now() FROM generate_series(1, $1::int) AS i`, [size]);
    await client.query(`
        INSERT INTO "operations"."deleted_record" ("model_name", "campus_uuid", "external_id", "deleted_at", "event_uuid", "expires_at", "created_at", "updated_at")
        SELECT 'mirror_file_manager.file', 'file-manager', md5('gone' || i)::uuid::text, now() - interval '2 days', md5('ge' || i)::uuid::text,
               now() + CASE WHEN i % 2 = 0 THEN interval '1 hour' ELSE interval '-1 hour' END, now(), now()
        FROM generate_series(1, $1::int / 10) AS i`, [size]);
    await client.query(`
        INSERT INTO "operations"."service_call" ("service", "operation", "status", "details", "created_at", "updated_at")
        SELECT 'file_manager', 'issue_read_grant', 'completed', '{"durationMs":40}', now() - ((i % 86400) || ' minutes')::interval, now() FROM generate_series(1, $1::int) AS i`, [size]);
    await client.query(`
        INSERT INTO "operations"."audit_log" ("subject", "action", "target", "target_uuid", "result", "created_at")
        SELECT 'client-1', 'captioning.create', 'captioning', md5('captioning' || i)::uuid, 'ok', now() - ((i % 525600) || ' minutes')::interval FROM generate_series(1, $1::int) AS i`, [size]);
    if (process.env.BENCH_BULK) {
        await client.query(`INSERT INTO "operations"."process_queue" ("type", "status", "details", "priority", "attempts", "dedupe_key", "available_at", "created_at", "updated_at")
            SELECT 'CAPTIONING_START', 'PENDING', jsonb_build_object('captioningUuid', md5('bulk' || i)::uuid), 100, 0, 'CAPTIONING_START|bulk|' || i, now(), now(), now()
            FROM generate_series(1, $1::int) AS i`, [Number(process.env.BENCH_BULK)]);
    }

    await client.query("SET session_replication_role = origin");
    await client.query("VACUUM ANALYZE");
    console.log(`Seeded ${size} captionings in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

const counts = await client.query(`
    SELECT (SELECT count(*) FROM "captioning"."captioning") AS captionings, (SELECT count(*) FROM "captioning"."track") AS tracks,
           (SELECT count(*) FROM "operations"."process_queue") AS jobs, (SELECT count(*) FROM "resilientmq"."outbox_events") AS outbox,
           (SELECT count(*) FROM "resilientmq"."inbox_events") AS inbox, (SELECT count(*) FROM "resilientmq"."metric_events") AS metrics`);

console.log(JSON.stringify(counts.rows[0]));

const file = (await client.query("SELECT \"file_uuid\" FROM \"captioning\".\"captioning\" WHERE \"status\" = 'TRANSCRIBING' LIMIT 1")).rows[0]?.file_uuid ?? "00000000-0000-0000-0000-000000000001";
const transcription = (await client.query("SELECT \"transcription_uuid\" FROM \"captioning\".\"captioning\" WHERE \"status\" = 'TRANSCRIBING' LIMIT 1")).rows[0]?.transcription_uuid ?? file;
const middle = (await client.query("SELECT \"created_at\", \"uuid\" FROM \"captioning\".\"captioning\" ORDER BY \"created_at\" DESC OFFSET $1 LIMIT 1", [Math.floor(size / 2)])).rows[0];
const one = (await client.query("SELECT \"uuid\" FROM \"captioning\".\"captioning\" LIMIT 1")).rows[0]?.uuid;
const listWhere = "\"file_uuid\" <> '00000000-0000-0000-0000-000000000000'";

/** The statements, as the service sends them. Those that write run in a transaction that is rolled back. */
const statements = {
    "queue: claim one kind": `WITH "candidates" AS MATERIALIZED (
            SELECT candidate."id" FROM "operations"."process_queue" candidate
            WHERE candidate."type" = ANY('{TRANSCRIPTION_POLL}'::"operations"."ProcessType"[])
              AND candidate."status" IN ('PENDING', 'RETRYING') AND candidate."available_at" <= NOW() AND (TRUE)
            ORDER BY candidate."priority" ASC, candidate."available_at" ASC, candidate."id" ASC LIMIT 8 FOR UPDATE SKIP LOCKED)
        UPDATE "operations"."process_queue" SET "status" = 'PROCESSING', "locked_by" = 'bench', "locked_at" = NOW(), "updated_at" = NOW()
        FROM "candidates" WHERE "process_queue"."id" = "candidates"."id" RETURNING "process_queue"."id"`,
    "queue: claim a kind with nothing due": `WITH "candidates" AS MATERIALIZED (
            SELECT candidate."id" FROM "operations"."process_queue" candidate
            WHERE candidate."type" = ANY('{REMOTE_CANCELLATION}'::"operations"."ProcessType"[])
              AND candidate."status" IN ('PENDING', 'RETRYING') AND candidate."available_at" <= NOW() AND (TRUE)
            ORDER BY candidate."priority" ASC, candidate."available_at" ASC, candidate."id" ASC LIMIT 8 FOR UPDATE SKIP LOCKED)
        UPDATE "operations"."process_queue" SET "status" = 'PROCESSING', "locked_by" = 'bench', "locked_at" = NOW(), "updated_at" = NOW()
        FROM "candidates" WHERE "process_queue"."id" = "candidates"."id" RETURNING "process_queue"."id"`,
    "queue: claim every kind, joined to the picked set (before)": `WITH "candidates" AS MATERIALIZED (SELECT "picked"."id" FROM unnest('{CAPTIONING_START,MEDIA_PROVISION,TRANSCRIPTION_POLL,TRANSCRIPT_READY,TRANSLATION_POLL,TRANSLATION_READY,TRACK_PUBLICATION,RETENTION_CLEANUP,REMOTE_CANCELLATION}'::"operations"."ProcessType"[], '{2,2,8,2,8,2,8,1,8}'::int[]) AS "kind"("type", "room")
        CROSS JOIN LATERAL (SELECT c."id" FROM "operations"."process_queue" c WHERE c."type" = "kind"."type" AND c."status" IN ('PENDING','RETRYING') AND c."available_at" <= NOW()
        ORDER BY c."priority", c."available_at", c."id" LIMIT "kind"."room" FOR UPDATE SKIP LOCKED) AS "picked")
        UPDATE "operations"."process_queue" SET "status" = 'PROCESSING', "locked_by" = 'bench', "locked_at" = NOW() FROM "candidates" WHERE "process_queue"."id" = "candidates"."id"`,
    "queue: claim every kind, by an array of ids": `WITH "candidates" AS MATERIALIZED (SELECT "picked"."id" FROM unnest('{CAPTIONING_START,MEDIA_PROVISION,TRANSCRIPTION_POLL,TRANSCRIPT_READY,TRANSLATION_POLL,TRANSLATION_READY,TRACK_PUBLICATION,RETENTION_CLEANUP,REMOTE_CANCELLATION}'::"operations"."ProcessType"[], '{2,2,8,2,8,2,8,1,8}'::int[]) AS "kind"("type", "room")
        CROSS JOIN LATERAL (SELECT c."id" FROM "operations"."process_queue" c WHERE c."type" = "kind"."type" AND c."status" IN ('PENDING','RETRYING') AND c."available_at" <= NOW()
        ORDER BY c."priority", c."available_at", c."id" LIMIT "kind"."room" FOR UPDATE SKIP LOCKED) AS "picked")
        UPDATE "operations"."process_queue" SET "status" = 'PROCESSING', "locked_by" = 'bench', "locked_at" = NOW() WHERE "process_queue"."id" = ANY(ARRAY(SELECT "id" FROM "candidates"))`,
    "queue: recover expired leases": `UPDATE "operations"."process_queue" SET "status" = 'PENDING', "attempts" = "attempts" + 1, "locked_by" = NULL, "locked_at" = NULL, "updated_at" = NOW()
        WHERE "status" = 'PROCESSING' AND "type" = ANY('{CAPTIONING_START,MEDIA_PROVISION,TRANSCRIPTION_POLL,TRANSCRIPT_READY,TRANSLATION_POLL,TRANSLATION_READY,TRACK_PUBLICATION,RETENTION_CLEANUP,REMOTE_CANCELLATION}'::"operations"."ProcessType"[])
          AND "locked_at" <= NOW() - interval '5 minutes'`,
    "queue: count waiting": `SELECT COUNT(*) FROM "operations"."process_queue" WHERE "type" IN ('CAPTIONING_START','MEDIA_PROVISION','TRANSCRIPTION_POLL','TRANSCRIPT_READY','TRANSLATION_POLL','TRANSLATION_READY','TRACK_PUBLICATION','RETENTION_CLEANUP','REMOTE_CANCELLATION') AND "status" IN ('PENDING','RETRYING')`,
    "queue: operations by type and status, whole table (before)": "SELECT \"type\", \"status\", COUNT(*), MIN(\"available_at\") FROM \"operations\".\"process_queue\" GROUP BY \"type\", \"status\"",
    "queue: operations by type and status, open jobs only": "SELECT \"type\", \"status\", COUNT(*), MIN(\"available_at\") FROM \"operations\".\"process_queue\" WHERE \"status\" IN ('PENDING', 'PROCESSING', 'RETRYING', 'FAILED') GROUP BY \"type\", \"status\"",
    "sweeper: past deadline": `SELECT "uuid" FROM "captioning"."captioning" WHERE "deadline_at" <= now() AND "status"::text IN (${ACTIVE}) ORDER BY "deadline_at" LIMIT 100`,
    "sweeper: complete parts": `SELECT "part"."captioning_uuid"::text AS "uuid", "part"."origin" FROM "captioning"."result_part" AS "part"
        JOIN "captioning"."captioning" AS "captioning" ON "captioning"."uuid" = "part"."captioning_uuid"
        WHERE "captioning"."status"::text IN ('TRANSCRIPTION_REQUESTED','TRANSCRIBING','TRANSLATION_REQUESTED','TRANSLATING') AND "captioning"."updated_at" < now() - interval '1 minute'
          AND ("part"."origin" = 'transcription' OR "part"."origin" LIKE 'translation:%')
        GROUP BY 1, 2 HAVING count(*) >= max("part"."count") LIMIT 100`,
    "sweeper: undelivered orders": "SELECT \"id\", \"type\", \"payloadJson\" FROM \"resilientmq\".\"outbox_events\" WHERE \"namespace\" = 'captioning' AND \"status\" = 'UNDELIVERED' LIMIT 100",
    "api: list, first page": `SELECT * FROM "captioning"."captioning" WHERE ${listWhere} ORDER BY "created_at" DESC, "uuid" DESC LIMIT 51 OFFSET 0`,
    "api: list, count": `SELECT COUNT(*) FROM (SELECT "uuid" FROM "captioning"."captioning" WHERE ${listWhere}) AS sub`,
    "api: list, page 100": `SELECT * FROM "captioning"."captioning" WHERE ${listWhere} ORDER BY "created_at" DESC, "uuid" DESC LIMIT 51 OFFSET 4950`,
    "api: list, cursor in the middle": `SELECT * FROM "captioning"."captioning" WHERE ${listWhere} AND ("created_at" < '${middle?.created_at?.toISOString()}' OR ("created_at" = '${middle?.created_at?.toISOString()}' AND "uuid" < '${middle?.uuid}')) ORDER BY "created_at" DESC, "uuid" DESC LIMIT 51`,
    "api: list of an owner": `SELECT * FROM "captioning"."captioning" WHERE "owner" = 'client-1' AND ${listWhere} ORDER BY "created_at" DESC, "uuid" DESC LIMIT 51 OFFSET 0`,
    "api: list of an owner, count": `SELECT COUNT(*) FROM (SELECT "uuid" FROM "captioning"."captioning" WHERE "owner" = 'client-1' AND ${listWhere}) AS sub`,
    "api: list by status": `SELECT * FROM "captioning"."captioning" WHERE "status" = 'TRANSCRIBING' AND ${listWhere} ORDER BY "created_at" DESC, "uuid" DESC LIMIT 51 OFFSET 0`,
    "api: list by status, count": `SELECT COUNT(*) FROM (SELECT "uuid" FROM "captioning"."captioning" WHERE "status" = 'TRANSCRIBING' AND ${listWhere}) AS sub`,
    "api: list by file": `SELECT * FROM "captioning"."captioning" WHERE "file_uuid" = '${file}' ORDER BY "created_at" DESC, "uuid" DESC LIMIT 51 OFFSET 0`,
    "api: list by reference": `SELECT * FROM "captioning"."captioning" WHERE "reference" = 'lesson-300' AND ${listWhere} ORDER BY "created_at" DESC, "uuid" DESC LIMIT 51 OFFSET 0`,
    "api: tracks of a page": `SELECT * FROM "captioning"."track" WHERE "captioning_uuid" IN (SELECT "uuid" FROM "captioning"."captioning" ORDER BY "created_at" DESC LIMIT 50) ORDER BY "kind", "language"`,
    "api: one captioning": `SELECT * FROM "captioning"."captioning" WHERE "uuid" = '${one}'`,
    "ledger: lock by transcription": `SELECT "uuid" FROM "captioning"."captioning" WHERE "transcription_uuid" = '${transcription}'::uuid AND "status"::text IN ('TRANSCRIPTION_REQUESTED','TRANSCRIBING') LIMIT 1 FOR UPDATE`,
    "admission: in progress for a file": `SELECT COUNT(*) FROM "captioning"."captioning" WHERE "file_uuid" = '${file}' AND "status" IN (${ACTIVE})`,
    "api: list by reference prefix": `SELECT "uuid" FROM "captioning"."captioning" WHERE "reference" LIKE 'campaign:%' ORDER BY "created_at" DESC, "uuid" DESC LIMIT 51`,
    "api: list by target language": `SELECT "uuid" FROM "captioning"."captioning" WHERE "targets" @> '["fr"]'::jsonb ORDER BY "created_at" DESC, "uuid" DESC LIMIT 51`,
    "api: list by language status": `SELECT "uuid" FROM "captioning"."captioning" WHERE "uuid" IN (SELECT "captioning_uuid" FROM "captioning"."track" WHERE "status" = 'FAILED' AND "language" = 'fr') ORDER BY "created_at" DESC, "uuid" DESC LIMIT 51`,
    "admission: stored tracks of a file": `SELECT COUNT(*) FROM "captioning"."track" t JOIN "captioning"."captioning" c ON c."uuid" = t."captioning_uuid" WHERE t."status" = 'STORED' AND c."file_uuid" = '${file}'`,
    "mirror: upsert with fired_at guard": `INSERT INTO "mirror_file_manager"."file" ("external_id", "status", "failure_reason", "last_event_fired_at", "last_event_uuid", "created_at", "updated_at")
        VALUES ('${file}'::uuid, 'available', NULL, now(), gen_random_uuid(), now(), now())
        ON CONFLICT ("external_id") DO UPDATE SET "status" = EXCLUDED."status", "last_event_fired_at" = EXCLUDED."last_event_fired_at", "last_event_uuid" = EXCLUDED."last_event_uuid", "updated_at" = now()
        WHERE "file"."last_event_fired_at" IS NULL OR "file"."last_event_fired_at" < EXCLUDED."last_event_fired_at" RETURNING ("xmax" = 0) AS "created"`,
    "mirror: deletion mark": `SELECT "deleted_at" FROM "operations"."deleted_record" WHERE "model_name" = 'mirror_file_manager.file' AND "campus_uuid" = 'file-manager' AND "external_id" = '${file}' AND "expires_at" > now()`,
    "outbox: claim a batch in one statement": `WITH "picked" AS MATERIALIZED (SELECT "id" FROM "resilientmq"."outbox_events" WHERE "namespace" = 'captioning' AND (("status" IN ('PENDING_PUBLICATION','PUBLICATION_ERROR') AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= now()))
        OR ("status" = 'PUBLISHING' AND ("leaseExpiresAt" IS NULL OR "leaseExpiresAt" <= now()))) ORDER BY "nextAttemptAt" ASC NULLS LAST, "createdAt" ASC, "id" ASC LIMIT 100 FOR UPDATE SKIP LOCKED)
        UPDATE "resilientmq"."outbox_events" e SET "status" = 'PUBLISHING', "fencingToken" = 'bench' FROM "picked" WHERE e."id" = "picked"."id"`,
    "outbox: candidates to publish (the connector's read, before)": `SELECT * FROM "resilientmq"."outbox_events" WHERE "namespace" = 'captioning' AND (("status" IN ('PENDING_PUBLICATION','PUBLICATION_ERROR') AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= now()))
        OR ("status" = 'PUBLISHING' AND ("leaseExpiresAt" IS NULL OR "leaseExpiresAt" <= now()))) ORDER BY "nextAttemptAt" ASC, "createdAt" ASC LIMIT 800`,
    "outbox: claim one": `UPDATE "resilientmq"."outbox_events" SET "status" = 'PUBLISHING', "fencingToken" = 'bench', "attempt" = "attempt" + 1 WHERE "namespace" = 'captioning' AND "messageId" = '${(await client.query("SELECT \"messageId\" FROM \"resilientmq\".\"outbox_events\" WHERE \"status\" = 'PENDING_PUBLICATION' LIMIT 1")).rows[0]?.messageId}'
        AND (("status" IN ('PENDING_PUBLICATION','PUBLICATION_ERROR') AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= now())) OR ("status" = 'PUBLISHING' AND ("leaseExpiresAt" IS NULL OR "leaseExpiresAt" <= now())))`,
    "inbox: claim one": `UPDATE "resilientmq"."inbox_events" SET "status" = 'PROCESSING' WHERE "namespace" = 'captioning' AND "serviceId" = 'subscriber' AND "messageId" = '${(await client.query("SELECT \"messageId\" FROM \"resilientmq\".\"inbox_events\" LIMIT 1")).rows[0]?.messageId}' AND "status" IN ('RECEIVED','RETRY')`,
    "operations: messages of the last hour of the namespace": "SELECT \"name\", COUNT(*) FROM \"resilientmq\".\"metric_events\" WHERE \"namespace\" = 'captioning' AND \"timestamp\" >= now() - interval '1 hour' GROUP BY \"name\"",
    "operations: messages of the last hour": "SELECT \"name\", COUNT(*) FROM \"resilientmq\".\"metric_events\" WHERE \"timestamp\" >= now() - interval '1 hour' GROUP BY \"name\"",
    "operations: calls of the last hour": "SELECT \"service\", count(*), count(*) FILTER (WHERE \"status\" = 'failed'), avg((\"details\"->>'durationMs')::numeric)::float FROM \"operations\".\"service_call\" WHERE \"created_at\" >= now() - interval '1 hour' GROUP BY 1 ORDER BY 1",
    "retention: finished jobs": "DELETE FROM \"operations\".\"process_queue\" WHERE \"id\" IN (SELECT \"id\" FROM \"operations\".\"process_queue\" WHERE \"status\" IN ('COMPLETED', 'CANCELED', 'SKIPPED') AND \"updated_at\" < now() - make_interval(days => 7) LIMIT 5000)",
    "retention: failed jobs": "DELETE FROM \"operations\".\"process_queue\" WHERE \"id\" IN (SELECT \"id\" FROM \"operations\".\"process_queue\" WHERE \"status\" IN ('FAILED', 'MISSING_INFORMATION') AND \"updated_at\" < now() - make_interval(days => 30) LIMIT 5000)",
    "retention: messages": "DELETE FROM \"resilientmq\".\"outbox_events\" WHERE \"id\" IN (SELECT \"id\" FROM \"resilientmq\".\"outbox_events\" WHERE \"status\" IN ('PUBLISHED', 'ABANDONED') AND \"createdAt\" < now() - make_interval(days => 7) LIMIT 5000)",
    "retention: received messages": "DELETE FROM \"resilientmq\".\"inbox_events\" WHERE \"id\" IN (SELECT \"id\" FROM \"resilientmq\".\"inbox_events\" WHERE \"status\" = 'DONE' AND \"createdAt\" < now() - make_interval(days => 7) LIMIT 5000)",
    "retention: metrics": "DELETE FROM \"resilientmq\".\"metric_events\" WHERE \"id\" IN (SELECT \"id\" FROM \"resilientmq\".\"metric_events\" WHERE \"createdAt\" < now() - make_interval(days => 30) LIMIT 5000)",
    "retention: service calls": "DELETE FROM \"operations\".\"service_call\" WHERE \"id\" IN (SELECT \"id\" FROM \"operations\".\"service_call\" WHERE \"created_at\" < now() - make_interval(days => 30) LIMIT 5000)",
    "retention: deletion marks": "DELETE FROM \"operations\".\"deleted_record\" WHERE \"id\" IN (SELECT \"id\" FROM \"operations\".\"deleted_record\" WHERE \"expires_at\" <= now() LIMIT 5000)",
    "retention: captionings": `WITH "removed" AS (DELETE FROM "captioning"."captioning" WHERE "uuid" IN (SELECT "uuid" FROM "captioning"."captioning" WHERE "status" IN ('COMPLETED', 'FAILED', 'CANCELED') AND "finished_at" < now() - make_interval(days => 30) LIMIT 5000) RETURNING "uuid", "finished_at")
        INSERT INTO "captioning"."captioning_tombstone" ("uuid", "finished_at") SELECT "uuid", "finished_at" FROM "removed" ON CONFLICT ("uuid") DO NOTHING`,
};

const only = process.env.BENCH_ONLY ? new RegExp(process.env.BENCH_ONLY) : null;
const results = [];

for (const [name, sql] of Object.entries(statements)) {
    if (only && !only.test(name)) continue;

    const times = [];
    let plan = null;

    for (let run = 0; run < runs; run++) {
        await client.query("BEGIN");

        try {
            const { rows } = await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);

            plan = rows[0]["QUERY PLAN"][0];
            times.push(plan["Execution Time"] + plan["Planning Time"]);
        } finally {
            await client.query("ROLLBACK");
        }
    }

    const nodes = [];
    const walk = (node) => {
        if (/Scan/.test(node["Node Type"])) nodes.push(`${node["Node Type"]}${node["Index Name"] ? ` ${node["Index Name"]}` : ""}${node["Relation Name"] ? ` on ${node["Relation Name"]}` : ""}`);
        for (const child of node.Plans ?? []) walk(child);
    };

    walk(plan.Plan);
    times.sort((a, b) => a - b);

    const buffers = (plan.Plan["Shared Hit Blocks"] ?? 0) + (plan.Plan["Shared Read Blocks"] ?? 0);

    results.push({ statement: name, ms: Number(times[Math.floor(times.length / 2)].toFixed(2)), buffers, scans: [...new Set(nodes)].join("; ") });

    if (process.env.BENCH_PLANS === "true") {
        const { rows } = await client.query("BEGIN; SELECT 1").then(() => client.query(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`)).finally(() => client.query("ROLLBACK"));

        console.log(`\n## ${name}\n${rows.map((row) => row["QUERY PLAN"]).join("\n")}`);
    }
}

console.log("\n| Statement | ms (median) | Buffers | Scans |\n|---|---|---|---|");

for (const row of results) console.log(`| ${row.statement} | ${row.ms} | ${row.buffers} | ${row.scans} |`);

await client.end();
