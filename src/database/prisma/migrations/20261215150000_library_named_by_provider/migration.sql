-- The file manager names a library by its provider and by what identifies it
-- there, no longer by a key. The captioning keeps the two as it is told them.
-- What the old column held was the key, which names nothing any more.

-- AlterTable
ALTER TABLE "captioning"."captioning" DROP COLUMN "library",
ADD COLUMN "library_provider" VARCHAR(40),
ADD COLUMN "library_external_id" VARCHAR(255);
