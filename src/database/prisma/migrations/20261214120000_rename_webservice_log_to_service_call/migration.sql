-- RenameEnum
ALTER TYPE "operations"."JobWebServiceStatus" RENAME TO "ServiceCallStatus";

-- RenameTable
ALTER TABLE "operations"."webservice_log" RENAME TO "service_call";
ALTER TABLE "operations"."service_call" RENAME CONSTRAINT "webservice_log_pkey" TO "service_call_pkey";
ALTER SEQUENCE "operations"."webservice_log_id_seq" RENAME TO "service_call_id_seq";

-- SplitName
ALTER TABLE "operations"."service_call" RENAME COLUMN "webservice_name" TO "operation";
ALTER TABLE "operations"."service_call" ADD COLUMN "service" TEXT NOT NULL DEFAULT '';
UPDATE "operations"."service_call" SET "service" = split_part("operation", '.', 1), "operation" = substr("operation", strpos("operation", '.') + 1) WHERE strpos("operation", '.') > 0;
ALTER TABLE "operations"."service_call" ALTER COLUMN "service" DROP DEFAULT;

-- RenameIndex
ALTER INDEX "operations"."webservice_log_status_idx" RENAME TO "service_call_status_idx";
ALTER INDEX "operations"."webservice_log_created_at_idx" RENAME TO "service_call_created_at_idx";
DROP INDEX "operations"."webservice_log_webservice_name_status_idx";
CREATE INDEX "service_call_service_status_idx" ON "operations"."service_call"("service", "status");

-- RenameRetentionTarget
UPDATE "operations"."process_queue" SET "details" = jsonb_set("details", '{target}', '"service_call"') WHERE "type" = 'RETENTION_CLEANUP' AND "details"->>'target' = 'outbound_call';
