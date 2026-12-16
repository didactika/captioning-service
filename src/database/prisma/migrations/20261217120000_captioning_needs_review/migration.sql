-- A captioning whose transcription or translations reported stretches to check waits for a person.
--
-- NEEDS_REVIEW: every text is ready, the tracks are held and nothing is stored until a review
-- approves, transcribes again or rejects. HELD (track): its text is ready and awaits that decision.
-- review keeps what was reported, flat; retranscriptions counts the transcriptions a review asked
-- for again, part of the name of the requests sent. Nothing is dropped or changed: two enum values
-- and two columns with defaults are added.

-- AlterEnum
ALTER TYPE "captioning"."CaptioningStatus" ADD VALUE IF NOT EXISTS 'NEEDS_REVIEW' AFTER 'PUBLISHING';

-- AlterEnum
ALTER TYPE "captioning"."TrackStatus" ADD VALUE IF NOT EXISTS 'HELD' AFTER 'STORING';

-- AlterTable
ALTER TABLE "captioning"."captioning"
    ADD COLUMN "review" JSONB NOT NULL DEFAULT '[]',
    ADD COLUMN "retranscriptions" INTEGER NOT NULL DEFAULT 0;
