import { Inject, Injectable } from "@nestjs/common";
import { Prisma, ProcessStatus, type ProcessQueue, type ProcessType } from "@prisma/client";
import { createHash } from "node:crypto";
import { activeClient, runTransaction } from "../../database/transaction-context";
import type { DatabaseClient } from "../../types/database/transaction-context.types";
import { PrismaService } from "../../database/prisma.service";
import { LeaseLostError } from "./lease-lost.error";
import { PROCESS_IDENTITY_RESOLVER } from "./process-identity.token";
import type { IProcessQueue } from "../../types/queue/process-queue-contract.types";
import type { ProcessDetailsByType } from "../../types/queue/process-details.types";
import type { ProcessIdentityResolver } from "../../types/queue/process-identity.types";
import type { ClaimRoom, EnqueueOptions, ProcessUpdate } from "../../types/queue/process-queue.types";

/**
 * Reads and writes the process queue. Every statement that touches
 * `process_queue` lives here.
 *
 * Queueing is idempotent: two requests for the same work produce one row.
 * Sameness is the `dedupe_key` column, which is unique, so a duplicate is
 * refused by the database inside the same statement that would have created it.
 * The key is released when a process finishes in a way that allows the same work
 * to be asked for again — see {@link ProcessQueueService.KEY_RELEASING_STATUSES}.
 */
@Injectable()
export class ProcessQueueService {
    /** Statuses meaning the work has not finished yet. */
    public static readonly UNFINISHED_STATUSES: readonly ProcessStatus[] = [
        ProcessStatus.PENDING,
        ProcessStatus.RETRYING,
        ProcessStatus.PROCESSING,
    ];

    /**
     * Statuses that release the dedupe key when a process reaches them.
     *
     * `SKIPPED` releases it too: work deliberately not done is over, and the same
     * work asked for later (a notice that arrives once the record is known, a
     * medium asked for again) must be queued rather than refused by a row that
     * will never run again.
     *
     * The key is held for as long as a second request for the same work must be
     * refused: while the work is coming, and after `MISSING_INFORMATION`, which
     * is the answer that what the work is about does not exist. Without the
     * latter, every request would ask again for records deleted years ago, one
     * job each; retention removes the row eventually, which is what makes a
     * record that does appear later be asked for again.
     */
    private static readonly KEY_RELEASING_STATUSES: readonly ProcessStatus[] = [
        ProcessStatus.COMPLETED,
        ProcessStatus.FAILED,
        ProcessStatus.CANCELED,
        ProcessStatus.SKIPPED,
    ];

    /**
     * What a statement returns when it returns a whole queue row.
     *
     * Named rather than `*`, and not as a matter of taste. `*` makes the result
     * type of a prepared statement whatever the table happens to be when the
     * plan is made, and two of these columns are enums. Anything that
     * invalidates the cached plan — adding a value to `ProcessType` is the
     * ordinary way — then re-plans against a result type that is not the one
     * the statement was prepared with, and Postgres refuses it outright:
     * `cached plan must not change result type`. It surfaces as a deployment
     * step failing on a statement that is not wrong and had worked for weeks.
     * A named list fixes the result type at the statement, where nothing the
     * table does can move it.
     *
     * Qualified by table, because the claim returns from an `UPDATE ... FROM
     * "candidates"` whose other side has an `id` of its own.
     */
    private static readonly COLUMNS = Prisma.sql`
        "process_queue"."id", "process_queue"."type", "process_queue"."status",
        "process_queue"."details", "process_queue"."priority",
        "process_queue"."attempts", "process_queue"."dedupe_key",
        "process_queue"."available_at", "process_queue"."locked_by",
        "process_queue"."locked_at", "process_queue"."last_error",
        "process_queue"."created_at", "process_queue"."updated_at"
    `;

    /** Maximum length of `dedupe_key`. Longer keys are stored as a digest. */
    private static readonly MAX_DEDUPE_KEY_LENGTH = 255;

    /** Default priority. Lower values are claimed first. */
    private static readonly DEFAULT_PRIORITY = 100;

    public constructor(
        private readonly prisma: PrismaService,
        @Inject(PROCESS_IDENTITY_RESOLVER)
        private readonly identities: ProcessIdentityResolver,
    ) {}

    /**
     * The client the raw statements run on.
     *
     * Inside a transaction it has to be that transaction: creating a record
     * writes the row and queues its first check together, and a queue write
     * that went to the base client would land whether or not the row did.
     *
     * @returns The transactional client when one is open, the base client
     *          otherwise.
     */
    private get client(): DatabaseClient {
        return activeClient(this.prisma);
    }

    /**
     * Queues one piece of work, or returns the existing row when the same work
     * is already queued.
     *
     * @param type - Kind of work to queue.
     * @param details - What the work is about.
     * @param options - Priority and earliest run time.
     * @returns The process that will do the work, new or already queued.
     */
    public async enqueue<T extends ProcessType>(
        type: T,
        details: ProcessDetailsByType[T],
        options: EnqueueOptions = {},
    ): Promise<IProcessQueue> {
        const [queued] = await this.insertUnlessQueued(type, [details], options);

        if (queued) return queued;

        const dedupeKey = this.buildDedupeKey(type, details);

        return await this.client.processQueue.findUniqueOrThrow({
            where: { dedupeKey: dedupeKey ?? "" },
        });
    }

    /**
     * Queues several pieces of work of the same kind, ignoring duplicates within
     * the batch and work that is already queued.
     *
     * @param type - Kind of work to queue.
     * @param details - One payload per piece of work.
     * @param options - Priority and earliest run time.
     * @returns How many rows were queued.
     */
    public async enqueueMany<T extends ProcessType>(
        type: T,
        details: readonly ProcessDetailsByType[T][],
        options: EnqueueOptions = {},
    ): Promise<number> {
        const unique = new Map<string, ProcessDetailsByType[T]>();

        details.forEach((entry, index) => {
            unique.set(this.buildDedupeKey(type, entry) ?? `#${index}`, entry);
        });

        const queued = await this.insertUnlessQueued(type, [...unique.values()], options);

        return queued.length;
    }

    /**
     * Counts work of these kinds in the given statuses.
     *
     * @param types - Kinds of work to count.
     * @param statuses - Statuses to count. Pending and retrying by default,
     *                   which is the work still waiting to be claimed.
     * @returns How many rows match.
     */
    public async countByType(
        types: readonly ProcessType[],
        statuses: readonly ProcessStatus[] = [ProcessStatus.PENDING, ProcessStatus.RETRYING],
    ): Promise<number> {
        return this.count({
            type: { in: [...types] },
            status: { in: [...statuses] },
        });
    }

    /**
     * Counts the rows matching a Prisma filter.
     *
     * @param where - Conditions the counted rows must satisfy.
     * @returns How many rows match.
     */
    public async count(where: Prisma.ProcessQueueWhereInput): Promise<number> {
        return this.client.processQueue.count({ where });
    }

    /**
     * Assigns due work to one worker.
     *
     * Raw SQL because `FOR UPDATE SKIP LOCKED` is what makes the claim safe
     * between replicas and Prisma cannot express it.
     * The same statement applies the backoff, so a row that is not due yet is
     * passed over however many replicas are running.
     *
     * The candidate selection is a `MATERIALIZED` CTE rather than `WHERE id IN
     * (subquery)`: the planner is otherwise free to fold the `LIMIT`ed subquery
     * into the outer `UPDATE` and re-evaluate it per candidate row instead of
     * running it once, which — confirmed against a real database, not just
     * suspected — claims every eligible row instead of `limit` of them.
     * `MATERIALIZED` makes the one-shot execution the query actually needs a
     * guarantee rather than a planner's choice.
     *
     * Anything beyond that is the caller's: whatever ordering its own kind of
     * work needs arrives as `extraCondition`, which the queue does not read.
     *
     * @param types - Kinds of work the caller processes.
     * @param limit - Maximum number of rows to claim.
     * @param workerId - Identifier stored on the claimed rows.
     * @param extraCondition - A further condition every candidate must satisfy,
     *                         as SQL over the row aliased `candidate`.
     * @returns The claimed processes.
     */
    public async claim(
        types: readonly ProcessType[],
        limit: number,
        workerId: string,
        extraCondition: Prisma.Sql = Prisma.sql`TRUE`,
    ): Promise<ProcessQueue[]> {
        if (limit <= 0) return [];

        return this.client.$queryRaw<ProcessQueue[]>`
            WITH "candidates" AS MATERIALIZED (
                SELECT candidate."id" FROM "operations"."process_queue" candidate
                WHERE candidate."type" = ANY(${types}::"operations"."ProcessType"[])
                  AND candidate."status" IN (
                      ${ProcessStatus.PENDING}::"operations"."ProcessStatus",
                      ${ProcessStatus.RETRYING}::"operations"."ProcessStatus"
                  )
                  AND candidate."available_at" <= NOW()
                  AND (${extraCondition})
                ORDER BY candidate."priority" ASC, candidate."available_at" ASC, candidate."id" ASC
                LIMIT ${limit}
                FOR UPDATE SKIP LOCKED
            )
            UPDATE "operations"."process_queue"
            SET "status" = ${ProcessStatus.PROCESSING}::"operations"."ProcessStatus",
                "locked_by" = ${workerId},
                "locked_at" = NOW(),
                "updated_at" = NOW()
            FROM "candidates"
            WHERE "process_queue"."id" = "candidates"."id"
            RETURNING ${ProcessQueueService.COLUMNS}
        `;
    }

    /**
     * Claims work of several kinds in one statement, each kind up to its own
     * room, in the order of {@link ProcessQueueService.claim}.
     *
     * A worker runs up to nine kinds of work and claimed them one statement
     * each, nine statements every time a job ended or an idle worker looked
     * for work. Each kind is still read through its own index, in a
     * `LATERAL` subquery whose `LIMIT` is the room of that kind, and `FOR
     * UPDATE SKIP LOCKED` keeps the claim safe between replicas as before.
     * The rows picked are updated by their ids as an array: joined to the
     * picked set instead, the planner, which cannot know how many rows the
     * kinds give, read the whole queue to hash it (20 ms at 100 000 rows).
     * Raw SQL because Prisma can express neither.
     *
     * @param rooms - Each kind with room, how much room, and its own condition.
     * @param workerId - Identifier stored on the claimed rows.
     * @returns The claimed processes.
     */
    public async claimEach(rooms: readonly ClaimRoom[], workerId: string): Promise<ProcessQueue[]> {
        const open = rooms.filter((room) => room.limit > 0);

        if (open.length === 0) return [];

        const conditions = Prisma.join(open.map((room) => Prisma.sql`WHEN ${room.type}::"operations"."ProcessType" THEN (${room.condition})`), " ");

        return this.client.$queryRaw<ProcessQueue[]>`
            WITH "candidates" AS MATERIALIZED (
                SELECT "picked"."id"
                FROM unnest(${open.map((room) => room.type)}::"operations"."ProcessType"[], ${open.map((room) => room.limit)}::int[]) AS "kind"("type", "room")
                CROSS JOIN LATERAL (
                    SELECT candidate."id" FROM "operations"."process_queue" candidate
                    WHERE candidate."type" = "kind"."type"
                      AND candidate."status" IN (
                          ${ProcessStatus.PENDING}::"operations"."ProcessStatus",
                          ${ProcessStatus.RETRYING}::"operations"."ProcessStatus"
                      )
                      AND candidate."available_at" <= NOW()
                      AND (CASE "kind"."type" ${conditions} ELSE FALSE END)
                    ORDER BY candidate."priority" ASC, candidate."available_at" ASC, candidate."id" ASC
                    LIMIT "kind"."room"
                    FOR UPDATE SKIP LOCKED
                ) AS "picked"
            )
            UPDATE "operations"."process_queue"
            SET "status" = ${ProcessStatus.PROCESSING}::"operations"."ProcessStatus",
                "locked_by" = ${workerId},
                "locked_at" = NOW(),
                "updated_at" = NOW()
            WHERE "process_queue"."id" = ANY(ARRAY(SELECT "id" FROM "candidates"))
            RETURNING ${ProcessQueueService.COLUMNS}
        `;
    }

    /**
     * Makes queued work due now, when it waits for something that has just
     * happened, instead of letting it find out at its next look.
     *
     * Work that is running is left alone: it reads the state again when it
     * looks next.
     *
     * @param type - Kind of work.
     * @param details - What the work is about, as it was queued.
     * @returns How many processes were made due.
     */
    public async wake<T extends ProcessType>(type: T, details: ProcessDetailsByType[T]): Promise<number> {
        const dedupeKey = this.buildDedupeKey(type, details);

        if (dedupeKey === null) return 0;

        return await this.client.$executeRaw(Prisma.sql`
            UPDATE "operations"."process_queue"
            SET "available_at" = NOW(), "updated_at" = NOW()
            WHERE "dedupe_key" = ${dedupeKey}
              AND "status" IN (${ProcessStatus.PENDING}::"operations"."ProcessStatus", ${ProcessStatus.RETRYING}::"operations"."ProcessStatus")
              AND "available_at" > NOW()`);
    }

    /**
     * Extends the lease on processes a worker is still running.
     *
     * Without this, work taking longer than the lease would be reclaimed by
     * another replica while it is still running.
     *
     * @param ids - Processes the worker holds.
     * @param workerId - Owner of the lease. A lease taken over by another worker
     *                   is not extended.
     * @returns How many leases were extended.
     */
    public async extendLease(ids: readonly number[], workerId: string): Promise<number> {
        if (ids.length === 0) return 0;

        return await this.client.$executeRaw(Prisma.sql`
            UPDATE "operations"."process_queue"
            SET "locked_at" = NOW()
            WHERE "id" IN (${Prisma.join([...ids])})
              AND "status" = ${ProcessStatus.PROCESSING}::"operations"."ProcessStatus"
              AND "locked_by" = ${workerId}`);
    }

    /**
     * Returns claimed processes to the queue without counting an attempt.
     *
     * Used on shutdown so that work interrupted by a restart is claimable
     * immediately instead of after the lease expires.
     *
     * @param ids - Processes to return.
     * @param workerId - Owner of the lease.
     * @returns How many processes were returned.
     */
    public async release(ids: readonly number[], workerId: string): Promise<number> {
        if (ids.length === 0) return 0;

        const { count } = await this.client.processQueue.updateMany({
            where: {
                id: { in: [...ids] },
                status: ProcessStatus.PROCESSING,
                lockedBy: workerId,
            },
            data: { status: ProcessStatus.PENDING, lockedBy: null, lockedAt: null },
        });

        return count;
    }

    /**
     * Writes the result of finished processes, clearing their leases and
     * releasing the dedupe key of those that may be queued again.
     *
     * Raw SQL for correctness: when the writer names itself, the row is written
     * only while that writer still holds its lease, in the same statement that
     * checks it, and the next run time is set by the database clock. A worker
     * whose lease expired, or that handed its work back on shutdown, must not
     * overwrite the row of the worker that took it over.
     *
     * @param updates - What to write for each process.
     * @param workerId - The worker writing, which must still hold every lease;
     *                   omitted, the rows are written whoever holds them.
     * @returns Resolves once every row is written.
     * @throws LeaseLostError when the worker no longer holds the lease of one of
     *         them; inside a transaction, nothing of it is written.
     *
     * One row, the case of every process a worker settles, is one statement on
     * the client in use, which is atomic by itself: wrapping it in a
     * transaction of its own cost a `BEGIN` and a `COMMIT` around every result
     * written. Several rows are written in one transaction.
     */
    public async saveResults(updates: readonly ProcessUpdate[], workerId?: string): Promise<void> {
        if (updates.length === 0) return;

        if (updates.length === 1) {
            await this.saveResult(this.client, updates[0]!, workerId);

            return;
        }

        await runTransaction(async (tx) => {
            for (const update of updates) await this.saveResult(tx, update, workerId);
        });
    }

    /**
     * Writes the result of one finished process: see {@link saveResults}.
     *
     * @param client - The client to write with.
     * @param update - What to write.
     * @param workerId - The worker writing, which must still hold the lease; omitted, the row is written whoever holds it.
     * @returns Resolves once the row is written.
     * @throws LeaseLostError when the worker no longer holds the lease.
     */
    private async saveResult(client: DatabaseClient, update: ProcessUpdate, workerId?: string): Promise<void> {
        const releases = ProcessQueueService.KEY_RELEASING_STATUSES.includes(update.status);
        const details = update.details ? JSON.stringify(update.details) : null;
        const availableAt = update.availableAt ?? null;
        const delayMs = update.delayMs === undefined ? null : Math.max(0, Math.round(update.delayMs));
        const writer = workerId ?? null;
        const written = await client.$executeRaw(Prisma.sql`
            UPDATE "operations"."process_queue"
            SET "status" = ${update.status}::"operations"."ProcessStatus",
                "attempts" = ${update.attempts},
                "locked_by" = NULL,
                "locked_at" = NULL,
                "last_error" = ${update.lastError ?? null},
                "dedupe_key" = CASE WHEN ${releases} THEN NULL ELSE "dedupe_key" END,
                "available_at" = COALESCE(NOW() + (${delayMs}::bigint * INTERVAL '1 millisecond'), ${availableAt}::timestamptz, "available_at"),
                "details" = COALESCE(${details}::jsonb, "details"),
                "updated_at" = NOW()
            WHERE "id" = ${update.id}
              AND (${writer}::text IS NULL
                   OR ("status" = ${ProcessStatus.PROCESSING}::"operations"."ProcessStatus" AND "locked_by" = ${writer}::text))`);

        if (written === 0 && writer !== null) throw new LeaseLostError(update.id);
    }

    /**
     * Writes the results of several finished processes in one statement, each
     * only while this worker still holds its lease.
     *
     * {@link ProcessQueueService.saveResults} writes row by row in a
     * transaction that fails whole when one lease was lost, which suits a
     * result written together with other changes. The results a worker writes
     * as its jobs end need neither: each stands alone, and a worker settling
     * the jobs that ended while it waited wrote them one commit each. Here
     * they are one statement and one commit, and a lost lease costs only its
     * own row. Raw SQL for the same reasons as `saveResults`, and because
     * Prisma cannot update many rows with a value each.
     *
     * @param updates - What to write for each process.
     * @param workerId - The worker writing, which must hold each lease.
     * @returns The ids of the processes written; any other had lost its lease.
     */
    public async saveMany(updates: readonly ProcessUpdate[], workerId: string): Promise<Set<number>> {
        if (updates.length === 0) return new Set();

        const rows = await this.client.$queryRaw<{ id: number }[]>(Prisma.sql`
            UPDATE "operations"."process_queue"
            SET "status" = "result"."status"::"operations"."ProcessStatus",
                "attempts" = "result"."attempts",
                "locked_by" = NULL,
                "locked_at" = NULL,
                "last_error" = "result"."last_error",
                "dedupe_key" = CASE WHEN "result"."releases" THEN NULL ELSE "process_queue"."dedupe_key" END,
                "available_at" = COALESCE(NOW() + ("result"."delay_ms"::bigint * INTERVAL '1 millisecond'), "result"."available_at"::timestamptz, "process_queue"."available_at"),
                "details" = COALESCE("result"."details"::jsonb, "process_queue"."details"),
                "updated_at" = NOW()
            FROM unnest(
                ${updates.map((update) => update.id)}::int[],
                ${updates.map((update) => update.status)}::text[],
                ${updates.map((update) => update.attempts)}::int[],
                ${updates.map((update) => update.lastError ?? null)}::text[],
                ${updates.map((update) => ProcessQueueService.KEY_RELEASING_STATUSES.includes(update.status))}::boolean[],
                ${updates.map((update) => (update.details ? JSON.stringify(update.details) : null))}::text[],
                ${updates.map((update) => (update.delayMs === undefined ? null : String(Math.max(0, Math.round(update.delayMs)))))}::text[],
                ${updates.map((update) => update.availableAt?.toISOString() ?? null)}::text[]
            ) AS "result"("id", "status", "attempts", "last_error", "releases", "details", "delay_ms", "available_at")
            WHERE "process_queue"."id" = "result"."id"
              AND "process_queue"."status" = ${ProcessStatus.PROCESSING}::"operations"."ProcessStatus"
              AND "process_queue"."locked_by" = ${workerId}
            RETURNING "process_queue"."id"`);

        return new Set(rows.map((row) => Number(row.id)));
    }

    /**
     * Returns to the queue work whose lease has expired, counting the run that
     * was lost as an attempt.
     *
     * A replica that stops mid-run leaves rows in `PROCESSING` that no claim
     * would ever look at again. The lost run counts, so work that keeps killing
     * the worker that runs it (memory, a crash) reaches the attempt ceiling and
     * fails instead of being picked up for ever. Raw SQL for correctness: the
     * lease is judged by the database clock, the one that wrote it.
     *
     * @param types - Kinds of work to check.
     * @param expiryMs - Leases not extended for this long are expired.
     * @returns How many processes were returned to the queue.
     */
    public async recoverExpiredLeases(
        types: readonly ProcessType[],
        expiryMs: number,
    ): Promise<number> {
        if (types.length === 0) return 0;

        return await this.client.$executeRaw(Prisma.sql`
            UPDATE "operations"."process_queue"
            SET "status" = ${ProcessStatus.PENDING}::"operations"."ProcessStatus",
                "attempts" = "attempts" + 1,
                "last_error" = 'LeaseExpired: the worker running it stopped answering',
                "locked_by" = NULL,
                "locked_at" = NULL,
                "updated_at" = NOW()
            WHERE "status" = ${ProcessStatus.PROCESSING}::"operations"."ProcessStatus"
              AND "type" = ANY(${[...types]}::"operations"."ProcessType"[])
              AND "locked_at" <= NOW() - (${Math.round(expiryMs)}::bigint * INTERVAL '1 millisecond')`);
    }

    /**
     * Inserts a batch of processes, skipping work that is already queued.
     *
     * Raw SQL because the guarantee is `INSERT ... ON CONFLICT DO NOTHING`: the
     * duplicate has to be refused inside the statement that would create it,
     * which is what makes queueing safe between replicas rather than dependent
     * on a read another replica cannot see.
     *
     * @param type - Kind of work.
     * @param details - One payload per row, already deduplicated within the batch.
     * @param options - Priority and earliest run time.
     * @returns The rows that were inserted, excluding the ones already queued.
     * "Now" is the database clock, the one the claim compares against: stamped
     * with this host's clock, a row would not be claimable until the two agree.
     */
    private async insertUnlessQueued<T extends ProcessType>(
        type: T,
        details: readonly ProcessDetailsByType[T][],
        options: EnqueueOptions,
    ): Promise<ProcessQueue[]> {
        if (details.length === 0) return [];

        const dedupeKeys: string[] = [];
        const payloads: string[] = [];

        for (const entry of details) {
            dedupeKeys.push(this.buildDedupeKey(type, entry) ?? "");
            payloads.push(JSON.stringify(entry));
        }

        const priority = options.priority ?? ProcessQueueService.DEFAULT_PRIORITY;
        const availableAt = options.availableAt ?? null;
        const delayMs = options.delayMs === undefined ? null : Math.max(0, Math.round(options.delayMs));

        return this.client.$queryRaw<ProcessQueue[]>`
            INSERT INTO "operations"."process_queue" (
                "type", "status", "details", "dedupe_key",
                "priority", "available_at", "created_at", "updated_at"
            )
            SELECT ${type}::"operations"."ProcessType",
                   ${ProcessStatus.PENDING}::"operations"."ProcessStatus",
                   entry."details"::jsonb,
                   NULLIF(entry."dedupe_key", ''),
                   ${priority},
                   COALESCE(NOW() + (${delayMs}::bigint * INTERVAL '1 millisecond'), ${availableAt}::timestamptz, NOW()),
                   NOW(),
                   NOW()
            FROM unnest(${dedupeKeys}::text[], ${payloads}::text[])
                AS entry("dedupe_key", "details")
            ON CONFLICT ("dedupe_key") DO NOTHING
            RETURNING ${ProcessQueueService.COLUMNS}
        `;
    }

    /**
     * Builds the key that decides whether two processes are the same work.
     *
     * What identifies a piece of work is the resolver behind
     * {@link PROCESS_IDENTITY_RESOLVER}, one answer per kind of work. All this
     * adds is a shape the column can hold: a key longer than the column is
     * stored as a digest of itself, which is as unique and always fits.
     *
     * @param type - Kind of work.
     * @param details - What the work is about.
     * @returns The key, or null when the kind has no identity and every request
     *          is separate work.
     */
    private buildDedupeKey<T extends ProcessType>(
        type: T,
        details: ProcessDetailsByType[T],
    ): string | null {
        const identity = this.identities.identityOf(type, details);

        if (identity.length === 0) return null;

        const key = [type as string, ...identity.map(String)].join("|");

        if (key.length <= ProcessQueueService.MAX_DEDUPE_KEY_LENGTH) return key;

        return `${type}|sha256=${createHash("sha256").update(key).digest("hex")}`;
    }
}
