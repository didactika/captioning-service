-- The fired_at of the language_detected applied to a captioning, so that of several for one
-- transcription the newest counts, whatever the order they arrive in. A new nullable column:
-- nothing existing is changed or dropped.

-- AlterTable
ALTER TABLE "captioning"."captioning" ADD COLUMN "language_detected_at" TIMESTAMPTZ(3);
