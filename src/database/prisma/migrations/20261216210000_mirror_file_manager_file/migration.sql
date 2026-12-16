-- The status of the files of the file manager, mirrored from its events (file_created,
-- file_imported, file_available, file_failed, file_expired, file_deleted) and from the reads of
-- its API: a captioning starts only for a file that is available, and the captionings of a file
-- that failed, expired or was deleted end. Only the status is mirrored, because it is all the
-- service reads. A row is never removed: it outlives the file as the mark of its deletion, so an
-- older event that arrives late changes nothing. Nothing existing is changed or dropped; the
-- table starts empty and a file it does not know is treated as before (it may start).

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "mirror_file_manager";

-- CreateEnum
CREATE TYPE "mirror_file_manager"."FileStatus" AS ENUM ('pending_upload', 'processing', 'available', 'failed', 'expired', 'deleted');

-- CreateTable
CREATE TABLE "mirror_file_manager"."file" (
    "uuid" UUID NOT NULL,
    "status" "mirror_file_manager"."FileStatus" NOT NULL,
    "failure_reason" VARCHAR(80),
    "last_event_fired_at" TIMESTAMPTZ(3),
    "last_event_uuid" UUID,
    "last_synced_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "file_pkey" PRIMARY KEY ("uuid")
);

-- "Now" is the database clock: when the triggers that stamp created_at and updated_at exist
-- (migration database_clock_updated_at), the new table gets them too, whichever of the two
-- migrations a database applied first.
DO $$
BEGIN
    IF to_regprocedure('"operations"."stamp_updated_at"()') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS "stamp_updated_at" ON "mirror_file_manager"."file";
        CREATE TRIGGER "stamp_updated_at" BEFORE INSERT OR UPDATE ON "mirror_file_manager"."file" FOR EACH ROW EXECUTE FUNCTION "operations"."stamp_updated_at"();
    END IF;

    IF to_regprocedure('"operations"."stamp_created_at"()') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS "stamp_created_at" ON "mirror_file_manager"."file";
        CREATE TRIGGER "stamp_created_at" BEFORE INSERT ON "mirror_file_manager"."file" FOR EACH ROW EXECUTE FUNCTION "operations"."stamp_created_at"();
    END IF;
END $$;
