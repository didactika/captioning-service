-- Every language of a captioning becomes a record with a life of its own, and a captioning no
-- longer ends completed_with_failures.
--
-- track: uuid (derived from the captioning and the language, a UUID version 5 named
-- "<captioning>:language:<language>" in the namespace of the request uuids, the same the service
-- computes), history (every move), attempts (1, and one more per retry) and translation_uuid (the
-- request.uuid of the translation that produces a translated language). The existing rows get
-- their uuid, one step of history with their status, and, when translated, the request of their
-- captioning.
--
-- captioning: the rows completed_with_failures move to COMPLETED, with the reason in their history;
-- the enum keeps the value, so that nothing is dropped.
--
-- Indexes for the new filters of GET /v1/captionings: a GIN index on targets (language), an index of
-- track by status and language (language_status), and a B-tree index with varchar_pattern_ops on
-- reference (reference_prefix), which Prisma cannot declare, so that LIKE 'prefix%' uses it
-- whatever the collation of the database.
--
-- RETRANSLATION: the job that sends a failed language to the translation service again.
--
-- Nothing is dropped: columns are added, rows are updated, and the two helper functions, needed
-- only to compute the uuids of the existing rows (SHA-1 without the pgcrypto extension), are
-- removed at the end.

-- AlterEnum
ALTER TYPE "operations"."ProcessType" ADD VALUE IF NOT EXISTS 'RETRANSLATION';

-- AlterTable
ALTER TABLE "captioning"."track"
    ADD COLUMN "uuid" UUID,
    ADD COLUMN "history" JSONB NOT NULL DEFAULT '[]',
    ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "translation_uuid" UUID;

-- Helper: SHA-1 of a message, as RFC 3174 defines it.
CREATE FUNCTION "captioning"."migration_sha1"(message BYTEA) RETURNS BYTEA LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
    mask CONSTANT BIGINT := 4294967295;
    h0 BIGINT := 1732584193;
    h1 BIGINT := 4023233417;
    h2 BIGINT := 2562383102;
    h3 BIGINT := 271733878;
    h4 BIGINT := 3285377520;
    a BIGINT; b BIGINT; c BIGINT; d BIGINT; e BIGINT; f BIGINT; k BIGINT; temp BIGINT;
    w BIGINT[];
    padded BYTEA;
    bits BIGINT := length(message)::BIGINT * 8;
    chunk INTEGER;
    t INTEGER;
    i INTEGER;
BEGIN
    padded := message || '\x80'::BYTEA;

    WHILE length(padded) % 64 <> 56 LOOP
        padded := padded || '\x00'::BYTEA;
    END LOOP;

    FOR i IN REVERSE 7..0 LOOP
        padded := padded || set_byte('\x00'::BYTEA, 0, ((bits >> (i * 8)) & 255)::INTEGER);
    END LOOP;

    FOR chunk IN 0..(length(padded) / 64 - 1) LOOP
        w := array_fill(0::BIGINT, ARRAY[80]);

        FOR t IN 0..15 LOOP
            w[t + 1] := (get_byte(padded, chunk * 64 + t * 4)::BIGINT << 24)
                | (get_byte(padded, chunk * 64 + t * 4 + 1)::BIGINT << 16)
                | (get_byte(padded, chunk * 64 + t * 4 + 2)::BIGINT << 8)
                | get_byte(padded, chunk * 64 + t * 4 + 3)::BIGINT;
        END LOOP;

        FOR t IN 16..79 LOOP
            temp := w[t - 2] # w[t - 7] # w[t - 13] # w[t - 15];
            w[t + 1] := ((temp << 1) | (temp >> 31)) & mask;
        END LOOP;

        a := h0; b := h1; c := h2; d := h3; e := h4;

        FOR t IN 0..79 LOOP
            IF t < 20 THEN
                f := (b & c) | ((~b & mask) & d);
                k := 1518500249;
            ELSIF t < 40 THEN
                f := b # c # d;
                k := 1859775393;
            ELSIF t < 60 THEN
                f := (b & c) | (b & d) | (c & d);
                k := 2400959708;
            ELSE
                f := b # c # d;
                k := 3395469782;
            END IF;

            temp := ((((a << 5) | (a >> 27)) & mask) + f + e + k + w[t + 1]) & mask;
            e := d;
            d := c;
            c := ((b << 30) | (b >> 2)) & mask;
            b := a;
            a := temp;
        END LOOP;

        h0 := (h0 + a) & mask;
        h1 := (h1 + b) & mask;
        h2 := (h2 + c) & mask;
        h3 := (h3 + d) & mask;
        h4 := (h4 + e) & mask;
    END LOOP;

    RETURN decode(lpad(to_hex(h0), 8, '0') || lpad(to_hex(h1), 8, '0') || lpad(to_hex(h2), 8, '0') || lpad(to_hex(h3), 8, '0') || lpad(to_hex(h4), 8, '0'), 'hex');
END;
$$;

-- Helper: the uuid of a language, as RequestUuids.language computes it.
CREATE FUNCTION "captioning"."migration_language_uuid"(captioning UUID, language TEXT) RETURNS UUID LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
    digest BYTEA;
BEGIN
    digest := substring("captioning"."migration_sha1"(decode('3f6c1e529b7a4d0e8a512c4d6e8f0a13', 'hex') || convert_to(captioning::TEXT || ':language:' || language, 'UTF8')) FROM 1 FOR 16);
    digest := set_byte(digest, 6, (get_byte(digest, 6) & 15) | 80);
    digest := set_byte(digest, 8, (get_byte(digest, 8) & 63) | 128);

    RETURN encode(digest, 'hex')::UUID;
END;
$$;

-- Backfill
UPDATE "captioning"."track" AS "track"
SET "uuid" = "captioning"."migration_language_uuid"("track"."captioning_uuid", "track"."language"),
    "translation_uuid" = CASE WHEN "track"."kind" = 'translated' THEN "captioning"."translation_uuid" ELSE NULL END,
    "history" = jsonb_build_array(jsonb_build_object(
        'status', lower("track"."status"::TEXT),
        'at', to_char(COALESCE("track"."stored_at", "captioning"."finished_at", "captioning"."updated_at") AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'reason', 'recorded before the languages kept a history'))
FROM "captioning"."captioning" AS "captioning"
WHERE "captioning"."uuid" = "track"."captioning_uuid";

ALTER TABLE "captioning"."track" ALTER COLUMN "uuid" SET NOT NULL;

DROP FUNCTION "captioning"."migration_language_uuid"(UUID, TEXT);
DROP FUNCTION "captioning"."migration_sha1"(BYTEA);

-- A captioning completed with failures is a completed one; its failed languages keep their outcome.
UPDATE "captioning"."captioning"
SET "status" = 'COMPLETED',
    "history" = "history" || jsonb_build_array(jsonb_build_object(
        'status', 'completed',
        'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'reason', 'completed_with_failures is no longer used: at least one language was stored or kept, and each language keeps its own outcome')),
    "updated_at" = now()
WHERE "status" = 'COMPLETED_WITH_FAILURES';

-- CreateIndex
CREATE UNIQUE INDEX "track_uuid_key" ON "captioning"."track"("uuid");

-- CreateIndex
CREATE INDEX "track_translation_uuid_idx" ON "captioning"."track"("translation_uuid");

-- CreateIndex
CREATE INDEX "track_status_language_captioning_uuid_idx" ON "captioning"."track"("status", "language", "captioning_uuid");

-- CreateIndex
CREATE INDEX "captioning_targets_idx" ON "captioning"."captioning" USING GIN ("targets" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "captioning_reference_prefix_idx" ON "captioning"."captioning"("reference" varchar_pattern_ops);
