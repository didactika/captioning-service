import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma, ProcessStatus } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

/** The statuses the queue is counted by: what waits, runs or failed. Finished work, most of the table, is left out, so the count reads the index of the statuses instead of the whole queue. */
const COUNTED: readonly ProcessStatus[] = [ProcessStatus.PENDING, ProcessStatus.PROCESSING, ProcessStatus.RETRYING, ProcessStatus.FAILED];

const WINDOW_SECONDS = 3600;

/**
 * What an operator needs to see without opening the database: the queue by type
 * and status, the figures of the messaging library and the calls to other
 * systems, over the last hour. The counts group whole tables, so each is kept
 * `OPERATIONS_CACHE_SECONDS` in the process that answered it: a dashboard
 * that asks every few seconds costs one count per period, not one per request.
 */
@Injectable()
export class OperationsService {
    private readonly cacheMs: number;

    private readonly namespace: string;

    private readonly cache = new Map<string, { at: number; value: Promise<unknown> }>();

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
    ) {
        this.cacheMs = (config.get<number>("OPERATIONS_CACHE_SECONDS") ?? 15) * 1000;
        this.namespace = config.getOrThrow<string>("EVENT_NAMESPACE");
    }

    /**
     * A value counted at most once per `OPERATIONS_CACHE_SECONDS`; a count that fails is not kept.
     *
     * @param key - What is counted.
     * @param count - Counts it.
     * @returns The value, counted now or a few seconds ago.
     */
    private async cached<T>(key: string, count: () => Promise<T>): Promise<T> {
        const kept = this.cache.get(key);

        if (kept && Date.now() - kept.at < this.cacheMs) return await kept.value as T;

        const value = count();

        this.cache.set(key, { at: Date.now(), value });
        value.catch(() => this.cache.delete(key));

        return await value;
    }

    /**
     * The queue by type of job.
     *
     * @returns Counters per type, and how long the oldest pending job has waited.
     */
    public async queue(): Promise<{ types: Record<string, unknown>[] }> {
        return await this.cached("queue", async () => await this.countQueue());
    }

    private async countQueue(): Promise<{ types: Record<string, unknown>[] }> {
        const rows = await this.prisma.processQueue.groupBy({ by: ["type", "status"], where: { status: { in: [...COUNTED] } }, _count: { _all: true }, _min: { availableAt: true } });
        const types = new Map<string, { type: string; pending: number; processing: number; retrying: number; failed: number; oldest_pending_seconds: number }>();

        for (const row of rows) {
            const entry = types.get(row.type) ?? { type: row.type, pending: 0, processing: 0, retrying: 0, failed: 0, oldest_pending_seconds: 0 };

            if (row.status === ProcessStatus.PENDING) {
                entry.pending += row._count._all;
                entry.oldest_pending_seconds = row._min.availableAt ? Math.max(0, Math.round((Date.now() - row._min.availableAt.getTime()) / 1000)) : 0;
            }

            if (row.status === ProcessStatus.PROCESSING) entry.processing += row._count._all;
            if (row.status === ProcessStatus.RETRYING) entry.retrying += row._count._all;
            if (row.status === ProcessStatus.FAILED) entry.failed += row._count._all;

            types.set(row.type, entry);
        }

        return { types: [...types.values()].sort((one, other) => one.type.localeCompare(other.type)) };
    }

    /**
     * The figures of the last hour. The calls to other services are grouped
     * in raw SQL because Prisma cannot average a number inside the JSON details of a call.
     *
     * @returns Messaging, queue and calls to the other services.
     */
    public async metrics(): Promise<Record<string, unknown>> {
        return await this.cached("metrics", async () => await this.countMetrics());
    }

    private async countMetrics(): Promise<Record<string, unknown>> {
        const since = new Date(Date.now() - WINDOW_SECONDS * 1000);
        const [metricRows, queue, calls] = await Promise.all([
            this.prisma.resilientMqMetricEvent.groupBy({ by: ["name"], where: { namespace: this.namespace, timestamp: { gte: since } }, _count: { _all: true } }),
            this.queue(),
            this.prisma.$queryRaw<{ service: string; total: bigint; failed: bigint; average_ms: number | null }[]>(Prisma.sql`
                SELECT "service",
                       count(*) AS "total",
                       count(*) FILTER (WHERE "status" = 'failed') AS "failed",
                       avg(("details"->>'durationMs')::numeric)::float AS "average_ms"
                FROM "operations"."service_call"
                WHERE "created_at" >= ${since}
                GROUP BY 1
                ORDER BY 1`),
        ]);
        const metric = (names: string[]): number => metricRows.filter((row) => names.some((name) => row.name.includes(name))).reduce((sum, row) => sum + row._count._all, 0);

        return {
            messaging: {
                window_seconds: WINDOW_SECONDS,
                published: metric(["published", "publish_success"]),
                consumed: metric(["consumed", "processed"]),
                retried: metric(["retry", "retried"]),
                dead_lettered: metric(["dead"]),
                reconnections: metric(["reconnect"]),
            },
            queue: {
                pending: queue.types.reduce((sum, one) => sum + Number(one.pending), 0),
                processing: queue.types.reduce((sum, one) => sum + Number(one.processing), 0),
                failed: queue.types.reduce((sum, one) => sum + Number(one.failed), 0),
            },
            service_calls: calls.map((row) => ({ service: row.service, total: Number(row.total), failed: Number(row.failed), average_ms: Math.round(row.average_ms ?? 0) })),
        };
    }

    /**
     * The figures of the last hour in the text format of Prometheus.
     *
     * @returns The text.
     */
    public async prometheus(): Promise<string> {
        const metrics = await this.metrics();
        const lines: string[] = [];
        const messaging = metrics.messaging as Record<string, number>;
        const queue = metrics.queue as Record<string, number>;

        for (const [name, value] of Object.entries(messaging)) if (name !== "window_seconds") lines.push(`service_messages_${name}_last_hour ${value}`);
        for (const [name, value] of Object.entries(queue)) lines.push(`service_queue_${name} ${value}`);

        for (const call of metrics.service_calls as { service: string; total: number; failed: number; average_ms: number }[]) {
            lines.push(`service_calls_last_hour{service="${call.service}"} ${call.total}`);
            lines.push(`service_calls_failed_last_hour{service="${call.service}"} ${call.failed}`);
            lines.push(`service_call_average_ms{service="${call.service}"} ${call.average_ms}`);
        }

        return `${lines.join("\n")}\n`;
    }

    /**
     * Whether the database answers.
     *
     * @returns Whether it does.
     */
    public async databaseReady(): Promise<boolean> {
        try {
            await this.prisma.$queryRaw`SELECT 1`;

            return true;
        } catch {
            return false;
        }
    }
}
