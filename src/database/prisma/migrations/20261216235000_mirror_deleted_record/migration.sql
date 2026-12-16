-- The mirror of the files of the file manager follows the rules of every mirror. Its row is named
-- by what the file manager calls the file, so the column "uuid" becomes "external_id": a rename,
-- no value changes. A deletion no longer keeps the row as its own mark: it removes the row and
-- leaves the mark in "operations"."deleted_record", which expires after DELETED_RECORD_RETENTION_MS
-- and is swept by the retention. The rows already written as 'deleted' stay as they are, and keep
-- their meaning. Nothing is dropped.
--
-- Stop the subscriber and the worker for the migration: a process of the previous version writes
-- the column by its old name. Their messages wait in their queues and their jobs return to the
-- queue when their leases expire.

-- AlterTable
ALTER TABLE "mirror_file_manager"."file" RENAME COLUMN "uuid" TO "external_id";

-- CreateTable
CREATE TABLE "operations"."deleted_record" (
    "id" SERIAL NOT NULL,
    "model_name" TEXT NOT NULL,
    "campus_uuid" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "deleted_at" TIMESTAMPTZ(3) NOT NULL,
    "event_uuid" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "deleted_record_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "deleted_record_expires_at_idx" ON "operations"."deleted_record"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "deleted_record_model_name_campus_uuid_external_id_key" ON "operations"."deleted_record"("model_name", "campus_uuid", "external_id");

-- "Now" is the database clock: the table gets the triggers that stamp created_at and updated_at,
-- as every table of the service has.
CREATE TRIGGER "stamp_updated_at" BEFORE INSERT OR UPDATE ON "operations"."deleted_record" FOR EACH ROW EXECUTE FUNCTION "operations"."stamp_updated_at"();
CREATE TRIGGER "stamp_created_at" BEFORE INSERT ON "operations"."deleted_record" FOR EACH ROW EXECUTE FUNCTION "operations"."stamp_created_at"();
