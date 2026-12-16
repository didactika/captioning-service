import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma, type ProcessQueue } from "@prisma/client";
import { PrismaService } from "../../../database/prisma.service";
import type { RetentionCleanupDetails } from "../../../types/queue/process-details.types";
import type { ProcessOutcome, ProcessRunner } from "../../../types/queue/process-queue.types";

const BATCH = 5000;

/**
 * Deletes what has passed its retention, one target per job, in batches so that
 * no statement holds a large lock: finished jobs, calls to other services, audit lines,
 * published and received messages (and orders nobody took, once settled),
 * metrics, the marks of mirrored records deleted once they expire
 * (`DELETED_RECORD_RETENTION_MS` after the deletion), and finished
 * captionings past `RETENTION_REQUEST_DAYS`. A captioning
 * removed leaves its uuid as a tombstone, kept `RETENTION_TOMBSTONE_DAYS`, so
 * that its order delivered again does not start it again.
 */
@Injectable()
export class RetentionRunner implements ProcessRunner {
    public constructor(
        private readonly config: ConfigService,
        private readonly prisma: PrismaService,
    ) {}

    /**
     * Runs the job.
     *
     * @param process - The job.
     * @returns How it went, with how many rows went.
     */
    public async run(process: ProcessQueue): Promise<ProcessOutcome> {
        const { target } = process.details as unknown as RetentionCleanupDetails;
        let removed = 0;

        for (;;) {
            const count = await this.prisma.$executeRaw(this.statement(target));

            removed += count;

            if (count < BATCH) break;
        }

        if (target === "captioning") removed += await this.prisma.$executeRaw(Prisma.sql`DELETE FROM "captioning"."captioning_tombstone" WHERE "removed_at" < now() - make_interval(days => ${this.config.getOrThrow<number>("RETENTION_TOMBSTONE_DAYS")})`);

        return { id: process.id, result: "succeeded", reason: `${removed} rows removed` };
    }

    /**
     * The statement that deletes one batch of a target. Raw SQL because Prisma
     * cannot limit a deletion, and an unlimited one on a large table would hold
     * its lock for minutes, and because a captioning and its tombstone are
     * written in one statement; every name is schema-qualified.
     *
     * @param target - The target.
     * @returns The statement.
     */
    private statement(target: RetentionCleanupDetails["target"]): Prisma.Sql {
        const days = (name: string): Prisma.Sql => Prisma.sql`now() - make_interval(days => ${this.config.getOrThrow<number>(name)})`;

        switch (target) {
            case "finished_job":
                return Prisma.sql`DELETE FROM "operations"."process_queue" WHERE "id" IN (SELECT "id" FROM "operations"."process_queue" WHERE "status" IN ('COMPLETED', 'CANCELED', 'SKIPPED') AND "updated_at" < ${days("RETENTION_FINISHED_JOB_DAYS")} LIMIT ${BATCH})`;
            case "failed_job":
                return Prisma.sql`DELETE FROM "operations"."process_queue" WHERE "id" IN (SELECT "id" FROM "operations"."process_queue" WHERE "status" IN ('FAILED', 'MISSING_INFORMATION') AND "updated_at" < ${days("RETENTION_FAILED_JOB_DAYS")} LIMIT ${BATCH})`;
            case "service_call":
                return Prisma.sql`DELETE FROM "operations"."service_call" WHERE "id" IN (SELECT "id" FROM "operations"."service_call" WHERE "created_at" < ${days("RETENTION_SERVICE_CALL_DAYS")} LIMIT ${BATCH})`;
            case "audit_entry":
                return Prisma.sql`DELETE FROM "operations"."audit_log" WHERE "id" IN (SELECT "id" FROM "operations"."audit_log" WHERE "created_at" < ${days("RETENTION_AUDIT_DAYS")} LIMIT ${BATCH})`;
            case "message":
                return Prisma.sql`DELETE FROM "resilientmq"."outbox_events" WHERE "id" IN (SELECT "id" FROM "resilientmq"."outbox_events" WHERE "status" IN ('PUBLISHED', 'ABANDONED') AND "createdAt" < ${days("RETENTION_MESSAGE_DAYS")} LIMIT ${BATCH})`;
            case "metric":
                return Prisma.sql`DELETE FROM "resilientmq"."metric_events" WHERE "id" IN (SELECT "id" FROM "resilientmq"."metric_events" WHERE "createdAt" < ${days("RETENTION_METRIC_DAYS")} LIMIT ${BATCH})`;
            case "received_message":
                return Prisma.sql`DELETE FROM "resilientmq"."inbox_events" WHERE "id" IN (SELECT "id" FROM "resilientmq"."inbox_events" WHERE "status" = 'DONE' AND "createdAt" < ${days("RETENTION_MESSAGE_DAYS")} LIMIT ${BATCH})`;
            case "deleted_record":
                return Prisma.sql`DELETE FROM "operations"."deleted_record" WHERE "id" IN (SELECT "id" FROM "operations"."deleted_record" WHERE "expires_at" <= now() LIMIT ${BATCH})`;
            case "captioning":
                return Prisma.sql`
                    WITH "removed" AS (
                        DELETE FROM "captioning"."captioning"
                        WHERE "uuid" IN (SELECT "uuid" FROM "captioning"."captioning" WHERE "status" IN ('COMPLETED', 'COMPLETED_WITH_FAILURES', 'FAILED', 'CANCELED') AND "finished_at" < ${days("RETENTION_REQUEST_DAYS")} LIMIT ${BATCH})
                        RETURNING "uuid", "finished_at"
                    )
                    INSERT INTO "captioning"."captioning_tombstone" ("uuid", "finished_at")
                    SELECT "uuid", "finished_at" FROM "removed"
                    ON CONFLICT ("uuid") DO NOTHING`;
        }
    }
}
