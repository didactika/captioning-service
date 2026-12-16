-- A captioning that waits for a review has not ended: the file keeps at most one such captioning
-- or one in progress. The partial unique index is built again with NEEDS_REVIEW in its condition.
--
-- Separate from the migration that adds NEEDS_REVIEW, because a value added to an enum cannot be
-- used in the transaction that adds it. No row changes: only the index is replaced, in one
-- transaction, so that no moment is left without it.

-- DropIndex
DROP INDEX "captioning"."captioning_one_active_per_file";

-- CreateIndex
CREATE UNIQUE INDEX "captioning_one_active_per_file" ON "captioning"."captioning"("file_uuid")
WHERE "status" IN ('WAITING', 'TRANSCRIPTION_REQUESTED', 'TRANSCRIBING', 'TRANSCRIBED', 'TRANSLATION_REQUESTED', 'TRANSLATING', 'PUBLISHING', 'NEEDS_REVIEW');
