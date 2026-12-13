-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "captioning";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "operations";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "resilientmq";

-- CreateEnum
CREATE TYPE "captioning"."CaptioningStatus" AS ENUM ('WAITING', 'TRANSCRIBING', 'TRANSLATING', 'COMPLETED', 'FAILED', 'CANCELED');

-- CreateEnum
CREATE TYPE "captioning"."CaptioningSource" AS ENUM ('event', 'order', 'api');

-- CreateEnum
CREATE TYPE "captioning"."CaptioningPriority" AS ENUM ('high', 'normal', 'low');

-- CreateEnum
CREATE TYPE "captioning"."TrackKind" AS ENUM ('original', 'translated');

-- CreateEnum
CREATE TYPE "captioning"."TrackStatus" AS ENUM ('PENDING', 'READY', 'STORED', 'KEPT', 'FAILED', 'CANCELED');

-- CreateEnum
CREATE TYPE "operations"."ProcessStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'RETRYING', 'CANCELED', 'SKIPPED', 'MISSING_INFORMATION');

-- CreateEnum
CREATE TYPE "operations"."ProcessType" AS ENUM ('CAPTIONING_START', 'TRANSCRIPTION_POLL', 'TRANSCRIPT_READY', 'TRANSLATION_POLL', 'TRANSLATION_READY', 'TRACK_PUBLICATION', 'RETENTION_CLEANUP');

-- CreateEnum
CREATE TYPE "operations"."JobWebServiceStatus" AS ENUM ('started', 'completed', 'failed');

-- CreateTable
CREATE TABLE "captioning"."captioning" (
    "uuid" UUID NOT NULL,
    "reference" VARCHAR(200),
    "priority" "captioning"."CaptioningPriority" NOT NULL DEFAULT 'normal',
    "source" "captioning"."CaptioningSource" NOT NULL,
    "owner" VARCHAR(255) NOT NULL,
    "file_uuid" UUID NOT NULL,
    "library" VARCHAR(300),
    "file_name" VARCHAR(500),
    "rendition" VARCHAR(100),
    "source_language" VARCHAR(16),
    "language" VARCHAR(16),
    "targets" JSONB NOT NULL,
    "status" "captioning"."CaptioningStatus" NOT NULL,
    "history" JSONB NOT NULL,
    "failure" JSONB,
    "transcription_uuid" UUID,
    "translation_uuid" UUID,
    "translation_done" BOOLEAN NOT NULL DEFAULT false,
    "grant_renewals" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "captioning_pkey" PRIMARY KEY ("uuid")
);

-- CreateTable
CREATE TABLE "captioning"."track" (
    "captioning_uuid" UUID NOT NULL,
    "language" VARCHAR(16) NOT NULL,
    "kind" "captioning"."TrackKind" NOT NULL,
    "status" "captioning"."TrackStatus" NOT NULL DEFAULT 'PENDING',
    "content" TEXT,
    "sha256" CHAR(64),
    "model" VARCHAR(200),
    "key" VARCHAR(100),
    "failure" JSONB,
    "stored_at" TIMESTAMPTZ(3),

    CONSTRAINT "track_pkey" PRIMARY KEY ("captioning_uuid","language")
);

-- CreateTable
CREATE TABLE "captioning"."result_part" (
    "captioning_uuid" UUID NOT NULL,
    "origin" VARCHAR(40) NOT NULL,
    "index" INTEGER NOT NULL,
    "count" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,

    CONSTRAINT "result_part_pkey" PRIMARY KEY ("captioning_uuid","origin","index")
);

-- CreateTable
CREATE TABLE "operations"."process_queue" (
    "id" SERIAL NOT NULL,
    "type" "operations"."ProcessType" NOT NULL,
    "status" "operations"."ProcessStatus" NOT NULL,
    "details" JSONB NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "dedupe_key" VARCHAR(255),
    "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" VARCHAR(100),
    "locked_at" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "process_queue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operations"."webservice_log" (
    "id" SERIAL NOT NULL,
    "webservice_name" TEXT NOT NULL,
    "status" "operations"."JobWebServiceStatus" NOT NULL DEFAULT 'started',
    "details" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webservice_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operations"."audit_log" (
    "id" BIGSERIAL NOT NULL,
    "subject" VARCHAR(255) NOT NULL,
    "action" VARCHAR(80) NOT NULL,
    "target" VARCHAR(255) NOT NULL,
    "target_uuid" UUID,
    "result" VARCHAR(40) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operations"."deleted_record" (
    "id" SERIAL NOT NULL,
    "model_name" VARCHAR(50) NOT NULL,
    "key" VARCHAR(1100) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deleted_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resilientmq"."inbox_events" (
    "id" TEXT NOT NULL,
    "namespace" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "type" TEXT,
    "payloadJson" JSONB NOT NULL,
    "routingKey" TEXT,
    "propertiesJson" JSONB,
    "status" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "instanceId" TEXT,
    "fencingToken" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "lastAttemptAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "errorName" TEXT,
    "errorMessage" TEXT,
    "errorStack" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resilientmq"."outbox_events" (
    "id" TEXT NOT NULL,
    "namespace" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "type" TEXT,
    "payloadJson" JSONB NOT NULL,
    "routingKey" TEXT,
    "propertiesJson" JSONB,
    "status" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "serviceId" TEXT,
    "instanceId" TEXT,
    "fencingToken" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3),
    "lastAttemptAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "errorName" TEXT,
    "errorMessage" TEXT,
    "errorStack" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resilientmq"."metric_events" (
    "id" TEXT NOT NULL,
    "namespace" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "messageId" TEXT,
    "serviceId" TEXT,
    "instanceId" TEXT,
    "attempt" INTEGER,
    "durationMs" INTEGER,
    "errorName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "metric_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "captioning_file_uuid_status_idx" ON "captioning"."captioning"("file_uuid", "status");

-- CreateIndex
CREATE INDEX "captioning_transcription_uuid_idx" ON "captioning"."captioning"("transcription_uuid");

-- CreateIndex
CREATE INDEX "captioning_translation_uuid_idx" ON "captioning"."captioning"("translation_uuid");

-- CreateIndex
CREATE INDEX "captioning_owner_created_at_uuid_idx" ON "captioning"."captioning"("owner", "created_at", "uuid");

-- CreateIndex
CREATE INDEX "captioning_created_at_uuid_idx" ON "captioning"."captioning"("created_at", "uuid");

-- CreateIndex
CREATE INDEX "captioning_status_finished_at_idx" ON "captioning"."captioning"("status", "finished_at");

-- CreateIndex
CREATE INDEX "captioning_reference_idx" ON "captioning"."captioning"("reference");

-- CreateIndex
CREATE INDEX "process_queue_type_status_available_at_priority_idx" ON "operations"."process_queue"("type", "status", "available_at", "priority");

-- CreateIndex
CREATE INDEX "process_queue_status_locked_at_idx" ON "operations"."process_queue"("status", "locked_at");

-- CreateIndex
CREATE UNIQUE INDEX "process_queue_dedupe_key_key" ON "operations"."process_queue"("dedupe_key");

-- CreateIndex
CREATE INDEX "webservice_log_status_idx" ON "operations"."webservice_log"("status");

-- CreateIndex
CREATE INDEX "webservice_log_webservice_name_status_idx" ON "operations"."webservice_log"("webservice_name", "status");

-- CreateIndex
CREATE INDEX "webservice_log_created_at_idx" ON "operations"."webservice_log"("created_at");

-- CreateIndex
CREATE INDEX "audit_log_created_at_idx" ON "operations"."audit_log"("created_at");

-- CreateIndex
CREATE INDEX "audit_log_target_uuid_idx" ON "operations"."audit_log"("target_uuid");

-- CreateIndex
CREATE INDEX "deleted_record_expires_at_idx" ON "operations"."deleted_record"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "deleted_record_model_name_key_key" ON "operations"."deleted_record"("model_name", "key");

-- CreateIndex
CREATE INDEX "inbox_events_namespace_status_leaseExpiresAt_idx" ON "resilientmq"."inbox_events"("namespace", "status", "leaseExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "inbox_events_namespace_serviceId_messageId_key" ON "resilientmq"."inbox_events"("namespace", "serviceId", "messageId");

-- CreateIndex
CREATE INDEX "outbox_events_namespace_status_nextAttemptAt_leaseExpiresAt_idx" ON "resilientmq"."outbox_events"("namespace", "status", "nextAttemptAt", "leaseExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_events_namespace_messageId_key" ON "resilientmq"."outbox_events"("namespace", "messageId");

-- CreateIndex
CREATE INDEX "metric_events_namespace_timestamp_idx" ON "resilientmq"."metric_events"("namespace", "timestamp");

-- CreateIndex
CREATE INDEX "metric_events_namespace_name_timestamp_idx" ON "resilientmq"."metric_events"("namespace", "name", "timestamp");

-- AddForeignKey
ALTER TABLE "captioning"."track" ADD CONSTRAINT "track_captioning_uuid_fkey" FOREIGN KEY ("captioning_uuid") REFERENCES "captioning"."captioning"("uuid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "captioning"."result_part" ADD CONSTRAINT "result_part_captioning_uuid_fkey" FOREIGN KEY ("captioning_uuid") REFERENCES "captioning"."captioning"("uuid") ON DELETE CASCADE ON UPDATE CASCADE;
