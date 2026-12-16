-- A file has at most one captioning that has not ended.
--
-- Checked before by a count and then an insert, which two requests for the same file could both
-- pass. A partial unique index makes the database the judge: the second insert fails with a
-- unique violation, which the service answers as captioning_in_progress. Prisma cannot declare
-- a partial index, so it lives here and is named in the doc comment of the model.
--
-- Separate from the migration that adds PUBLISHING, because a value added to an enum cannot be
-- used in the transaction that adds it. Nothing is changed when two captionings of one file are
-- already in progress: the migration stops and names the query that finds them, so that an
-- operator cancels the extra ones (DELETE /v1/captionings/{uuid}) and deploys again.

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "captioning"."captioning"
        WHERE "status" IN ('WAITING', 'TRANSCRIPTION_REQUESTED', 'TRANSCRIBING', 'TRANSCRIBED', 'TRANSLATION_REQUESTED', 'TRANSLATING', 'PUBLISHING')
        GROUP BY "file_uuid"
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Some files have more than one captioning in progress; list them with SELECT file_uuid, array_agg(uuid) FROM captioning.captioning WHERE status NOT IN (''COMPLETED'', ''COMPLETED_WITH_FAILURES'', ''FAILED'', ''CANCELED'') GROUP BY 1 HAVING count(*) > 1, cancel all but one of each and deploy again';
    END IF;
END $$;

-- CreateIndex
CREATE UNIQUE INDEX "captioning_one_active_per_file" ON "captioning"."captioning"("file_uuid")
WHERE "status" IN ('WAITING', 'TRANSCRIPTION_REQUESTED', 'TRANSCRIBING', 'TRANSCRIBED', 'TRANSLATION_REQUESTED', 'TRANSLATING', 'PUBLISHING');
