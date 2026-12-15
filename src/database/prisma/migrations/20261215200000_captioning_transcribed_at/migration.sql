-- AlterTable
ALTER TABLE "captioning"."captioning" ADD COLUMN "transcribed_at" TIMESTAMPTZ(3);

-- Captionings whose transcript already arrived whole stop holding a transcription slot.
UPDATE "captioning"."captioning" AS c
SET "transcribed_at" = now()
WHERE c."status" = 'TRANSCRIBING'
  AND EXISTS (
    SELECT 1 FROM "captioning"."result_part" AS p
    WHERE p."captioning_uuid" = c."uuid" AND p."origin" = 'transcription'
    GROUP BY p."captioning_uuid"
    HAVING count(*) >= max(p."count")
  );
