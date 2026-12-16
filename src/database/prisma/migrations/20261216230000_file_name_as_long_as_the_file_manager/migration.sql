-- The file manager names a file with up to 1024 characters; the captioning kept 500, so a
-- file_available of a file with a longer name could not be written and was retried until it
-- reached the dead-letter queue. The column only grows: no value is changed or dropped.

-- AlterTable
ALTER TABLE "captioning"."captioning" ALTER COLUMN "file_name" SET DATA TYPE VARCHAR(1024);
