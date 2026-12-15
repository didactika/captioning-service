-- When the file manager was asked, by the bus, for the caption a person wrote
-- in the language of the speech of the file. Its answer is waited for from
-- then, for MANUAL_CAPTION_WAIT_SECONDS at most.

-- AlterTable
ALTER TABLE "captioning"."captioning" ADD COLUMN "manual_caption_asked_at" TIMESTAMPTZ(3);
