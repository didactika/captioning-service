-- Clear statuses, a deadline per stage and the tombstones of removed captionings.
--
-- PUBLISHING: every text is ready and the stores of the tracks are awaited.
-- COMPLETED_WITH_FAILURES: at least one track stored or kept, at least one failed.
-- STORING (track): sent to the file manager by the bus, its answer awaited.
-- waiting_on, deadline_at, last_progress_at and resent_at are written only by the ledger;
-- grants keeps the uuids of the read grants, to revoke them when the captioning ends;
-- track.store_attempts counts the stores of a track sent by the bus, which a refusal that passes repeats.
-- Nothing is dropped: the new values and columns are added, and the captionings in progress
-- get a deadline three days away, so that none times out the moment this is deployed.

-- AlterEnum
ALTER TYPE "captioning"."CaptioningStatus" ADD VALUE IF NOT EXISTS 'PUBLISHING' AFTER 'TRANSLATING';
ALTER TYPE "captioning"."CaptioningStatus" ADD VALUE IF NOT EXISTS 'COMPLETED_WITH_FAILURES' AFTER 'COMPLETED';

-- AlterEnum
ALTER TYPE "captioning"."TrackStatus" ADD VALUE IF NOT EXISTS 'STORING' AFTER 'READY';

-- AlterTable
ALTER TABLE "captioning"."captioning"
    ADD COLUMN "waiting_on" VARCHAR(40) NOT NULL DEFAULT 'none',
    ADD COLUMN "deadline_at" TIMESTAMPTZ(3),
    ADD COLUMN "last_progress_at" TIMESTAMPTZ(3),
    ADD COLUMN "resent_at" TIMESTAMPTZ(3),
    ADD COLUMN "grants" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "captioning"."track" ADD COLUMN "store_attempts" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "captioning_deadline_at_idx" ON "captioning"."captioning"("deadline_at");

-- CreateTable
CREATE TABLE "captioning"."captioning_tombstone" (
    "uuid" UUID NOT NULL,
    "finished_at" TIMESTAMPTZ(3),
    "removed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "captioning_tombstone_pkey" PRIMARY KEY ("uuid")
);

-- CreateIndex
CREATE INDEX "captioning_tombstone_removed_at_idx" ON "captioning"."captioning_tombstone"("removed_at");

-- Backfill: the captionings in progress get a deadline from now, and their last progress is their last change.
UPDATE "captioning"."captioning"
SET "deadline_at" = now() + interval '3 days',
    "last_progress_at" = "updated_at"
WHERE "status"::text IN ('WAITING', 'TRANSCRIPTION_REQUESTED', 'TRANSCRIBING', 'TRANSCRIBED', 'TRANSLATION_REQUESTED', 'TRANSLATING');
