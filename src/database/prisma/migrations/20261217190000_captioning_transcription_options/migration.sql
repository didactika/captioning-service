-- The options of the transcription a review asked for when it sent the captioning back to the
-- transcription: the transcript mode (verbatim or clean) and the longest region the transcription
-- cuts the medium in, in seconds. Every later transcription of the captioning sends them in
-- options.transcript_mode and options.region_max_seconds; null sends nothing, which keeps the
-- defaults of the transcription service. Nothing is dropped or changed: two nullable columns are added.

-- AlterTable
ALTER TABLE "captioning"."captioning"
    ADD COLUMN "transcript_mode" VARCHAR(16),
    ADD COLUMN "region_max_seconds" DOUBLE PRECISION;
