import { Prisma, type PrismaClient } from "@prisma/client";
import { EventPublishStatus, type ClaimedPublishEvent, type DistributedPublisherEventStore, type EventMessage, type PublishClaimRequest, type PublishTransitionRequest } from "@resilientmq/core";
import { randomUUID } from "node:crypto";
import type { OutboxRow, PendingCompletion } from "../../types/events/batched-outbox.types";

/** The status of a row a publisher holds under its lease. */
const CLAIMED = "PUBLISHING";

/** The most publications written as published by one statement. */
const MAX_COMPLETIONS = 500;

/**
 * Claims and completes the messages of the outbox in batches.
 *
 * The connector of the messaging library reads up to eight times the batch
 * and then claims each row with its own `UPDATE`, and writes each publication
 * confirmed by the broker with another: two statements, and two commits, per
 * message. Measured with 450 captionings, those statements were a quarter of
 * the commits of the whole service. Here a batch is claimed by one statement
 * (`FOR UPDATE SKIP LOCKED`, so that replicas never take the same row), and
 * the publications confirmed while a write is on its way are written together
 * by the next one: group commit, which costs nothing when the outbox is quiet
 * and turns hundreds of commits into a few when it is busy.
 *
 * The rows, statuses, leases and fencing tokens are those of the connector,
 * so the connector's own transitions (a release after a failure) keep working
 * on them. Raw SQL because Prisma can express neither the claim nor the
 * batched update.
 */
export class BatchedOutbox {
    private readonly pending: PendingCompletion[] = [];

    private writing: Promise<void> | null = null;

    private constructor(
        private readonly client: PrismaClient,
        private readonly namespace: string,
    ) {}

    /**
     * Wraps a store of the connector: everything is its own but the claim of a
     * batch and the completion of a publication.
     *
     * @param store - The store of the connector.
     * @param client - The database client.
     * @param namespace - The namespace of the outbox.
     * @returns The store with batched claims and completions.
     */
    public static over<T extends DistributedPublisherEventStore>(store: T, client: PrismaClient, namespace: string): T {
        const outbox = new BatchedOutbox(client, namespace);
        const batched = Object.create(store) as T;

        batched.claimPendingEvents = async (request: PublishClaimRequest): Promise<ClaimedPublishEvent[]> => await outbox.claim(request);
        batched.completePublishedEvent = async (request: PublishTransitionRequest): Promise<boolean> => await outbox.complete(request);

        return batched;
    }

    /**
     * Claims up to `limit` messages that are due: never tried, failed and due
     * again, or held under a lease that expired. Oldest first, as the
     * connector orders them.
     *
     * @param request - Who claims, how many and for how long.
     * @returns The claimed messages, each with the fencing token of the batch.
     */
    public async claim(request: PublishClaimRequest): Promise<ClaimedPublishEvent[]> {
        if (request.limit <= 0) return [];

        const fencingToken = randomUUID();
        const leaseExpiresAt = request.now + request.leaseDurationMs;
        const now = BatchedOutbox.at(request.now);
        const rows = await this.client.$queryRaw<OutboxRow[]>(Prisma.sql`
            WITH "picked" AS MATERIALIZED (
                SELECT "id" FROM "resilientmq"."outbox_events"
                WHERE "namespace" = ${this.namespace}
                  AND (("status" IN (${EventPublishStatus.PENDING}, ${EventPublishStatus.ERROR}) AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${now}::timestamp))
                       OR ("status" = ${CLAIMED} AND ("leaseExpiresAt" IS NULL OR "leaseExpiresAt" <= ${now}::timestamp)))
                ORDER BY "nextAttemptAt" ASC NULLS LAST, "createdAt" ASC, "id" ASC
                LIMIT ${request.limit}
                FOR UPDATE SKIP LOCKED
            )
            UPDATE "resilientmq"."outbox_events" AS "event"
            SET "status" = ${CLAIMED},
                "serviceId" = ${request.serviceId},
                "instanceId" = ${request.instanceId},
                "fencingToken" = ${fencingToken},
                "leaseExpiresAt" = ${BatchedOutbox.at(leaseExpiresAt)}::timestamp,
                "lastAttemptAt" = ${now}::timestamp,
                "attempt" = "event"."attempt" + 1,
                "errorName" = NULL,
                "errorMessage" = NULL,
                "errorStack" = NULL,
                "updatedAt" = ${now}::timestamp
            FROM "picked"
            WHERE "event"."id" = "picked"."id"
            RETURNING "event"."id", "event"."messageId", "event"."type", "event"."routingKey", "event"."payloadJson", "event"."propertiesJson", "event"."nextAttemptAt", "event"."createdAt"`);

        return rows
            .sort((one, other) => BatchedOutbox.order(one, other))
            .map((row) => ({ event: BatchedOutbox.eventOf(row), fencingToken, leaseExpiresAt }));
    }

    /**
     * Writes a confirmed publication as published, with the others confirmed
     * meanwhile, under the lease that claimed it.
     *
     * @param request - The publication and its claim.
     * @returns Whether the claim still held, so that the row was written.
     */
    public async complete(request: PublishTransitionRequest): Promise<boolean> {
        const written = new Promise<boolean>((resolve, reject) => {
            this.pending.push({ request, resolve, reject });
        });

        this.writing ??= this.writeAll();

        return await written;
    }

    /**
     * Writes every waiting completion, batch after batch, until none waits.
     * The completions that arrive while a batch is written join the next one.
     */
    private async writeAll(): Promise<void> {
        await new Promise<void>((resolve) => { setImmediate(resolve); });

        try {
            while (this.pending.length > 0) await this.write(this.pending.splice(0, MAX_COMPLETIONS));
        } finally {
            this.writing = null;
        }
    }

    /**
     * Writes one batch of completions in one statement.
     *
     * @param batch - The completions.
     */
    private async write(batch: readonly PendingCompletion[]): Promise<void> {
        try {
            const rows = await this.client.$queryRaw<{ messageId: string }[]>(Prisma.sql`
                UPDATE "resilientmq"."outbox_events" AS "event"
                SET "status" = ${EventPublishStatus.PUBLISHED},
                    "serviceId" = NULL,
                    "instanceId" = NULL,
                    "fencingToken" = NULL,
                    "leaseExpiresAt" = NULL,
                    "nextAttemptAt" = NULL,
                    "publishedAt" = "done"."at"::timestamp,
                    "updatedAt" = "done"."at"::timestamp,
                    "errorName" = NULL,
                    "errorMessage" = NULL,
                    "errorStack" = NULL
                FROM unnest(
                    ${batch.map((one) => one.request.event.messageId)}::text[],
                    ${batch.map((one) => String(one.request.fencingToken))}::text[],
                    ${batch.map((one) => one.request.serviceId)}::text[],
                    ${batch.map((one) => one.request.instanceId)}::text[],
                    ${batch.map((one) => BatchedOutbox.at(one.request.now))}::text[]
                ) AS "done"("message_id", "token", "service_id", "instance_id", "at")
                WHERE "event"."namespace" = ${this.namespace}
                  AND "event"."messageId" = "done"."message_id"
                  AND "event"."status" = ${CLAIMED}
                  AND "event"."serviceId" = "done"."service_id"
                  AND "event"."instanceId" = "done"."instance_id"
                  AND "event"."fencingToken" = "done"."token"
                RETURNING "event"."messageId"`);
            const written = new Set(rows.map((row) => row.messageId));

            for (const one of batch) one.resolve(written.has(one.request.event.messageId));
        } catch (error) {
            for (const one of batch) one.reject(error);
        }
    }

    /**
     * An instant as the outbox columns keep it: `timestamp(3)` without a zone,
     * in UTC, which is how Prisma writes them. The zone of the text is ignored
     * by the cast, so the value is the same whatever the zone of the session.
     *
     * @param ms - Unix time in milliseconds.
     * @returns The instant as ISO 8601 text.
     */
    private static at(ms: number): string {
        return new Date(ms).toISOString();
    }

    /**
     * The order of the connector: due retries first, then by age.
     *
     * @param one - A row.
     * @param other - Another row.
     * @returns The comparison.
     */
    private static order(one: OutboxRow, other: OutboxRow): number {
        const next = (row: OutboxRow): number => row.nextAttemptAt === null ? Number.POSITIVE_INFINITY : new Date(row.nextAttemptAt).getTime();

        return next(one) - next(other) || new Date(one.createdAt).getTime() - new Date(other.createdAt).getTime() || one.id.localeCompare(other.id);
    }

    /**
     * The message of a row, as the connector reads it back.
     *
     * @param row - The row.
     * @returns The message.
     */
    private static eventOf(row: OutboxRow): EventMessage {
        return {
            messageId: row.messageId,
            payload: row.payloadJson,
            ...(row.type !== null ? { type: row.type } : {}),
            ...(row.routingKey !== null ? { routingKey: row.routingKey } : {}),
            ...(row.propertiesJson !== null && row.propertiesJson !== undefined ? { properties: row.propertiesJson as EventMessage["properties"] } : {}),
        };
    }
}
