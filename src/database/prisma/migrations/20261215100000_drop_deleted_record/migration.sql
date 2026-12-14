DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "operations"."deleted_record") THEN
        RAISE EXCEPTION 'operations.deleted_record holds rows, and this service never wrote any: find out where they came from before the table goes';
    END IF;
END $$;

UPDATE "operations"."process_queue"
SET "status" = 'CANCELED', "updated_at" = now()
WHERE "type" = 'RETENTION_CLEANUP'
  AND "details"->>'target' = 'deleted_record'
  AND "status" IN ('PENDING', 'PROCESSING', 'RETRYING');

DROP TABLE "operations"."deleted_record";
