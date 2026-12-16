-- The claim orders by priority, then available_at and id: an index in that order lets it read the first due rows instead of sorting every due row of the type.
DROP INDEX IF EXISTS "operations"."process_queue_type_status_available_at_priority_idx";
CREATE INDEX IF NOT EXISTS "process_queue_type_status_priority_available_at_id_idx" ON "operations"."process_queue"("type", "status", "priority", "available_at", "id");

-- Retention deletes finished rows by status and age.
CREATE INDEX IF NOT EXISTS "process_queue_status_updated_at_idx" ON "operations"."process_queue"("status", "updated_at");
