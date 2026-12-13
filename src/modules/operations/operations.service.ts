import { Injectable } from "@nestjs/common";
import { Prisma, ProcessStatus } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

const WINDOW_SECONDS = 3600;

/**
 * What an operator needs to see without opening the database: the queue by type
 * and status, the figures of the messaging library and the calls to other
 * systems, over the last hour.
 */
@Injectable()
export class OperationsService {
    public constructor(private readonly prisma: PrismaService) {}

    /**
     * The queue by type of job.
     *
     * @returns Counters per type, and how long the oldest pending job has waited.
     */
    public async queue(): Promise<{ types: Record<string, unknown>[] }> {
        const rows = await this.prisma.processQueue.groupBy({ by: ["type", "status"], _count: { _all: true }, _min: { availableAt: true } });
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
     * The figures of the last hour.
     *
     * @returns Messaging, queue and outbound calls.
     */
    public async metrics(): Promise<Record<string, unknown>> {
        const since = new Date(Date.now() - WINDOW_SECONDS * 1000);
        const [metricRows, queue, calls] = await Promise.all([
            this.prisma.resilientMqMetricEvent.groupBy({ by: ["name"], where: { timestamp: { gte: since } }, _count: { _all: true } }),
            this.queue(),
            // Grouped in SQL because the target is the prefix of the call name and Prisma cannot group by part of a column.
            this.prisma.$queryRaw<{ target: string; total: bigint; failed: bigint; average_ms: number | null }[]>(Prisma.sql`
                SELECT split_part("webservice_name", '.', 1) AS "target",
                       count(*) AS "total",
                       count(*) FILTER (WHERE "status" = 'failed') AS "failed",
                       avg(("details"->>'durationMs')::numeric)::float AS "average_ms"
                FROM "operations"."webservice_log"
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
            outbound_calls: calls.map((row) => ({ target: row.target, total: Number(row.total), failed: Number(row.failed), average_ms: Math.round(row.average_ms ?? 0) })),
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

        for (const call of metrics.outbound_calls as { target: string; total: number; failed: number; average_ms: number }[]) {
            lines.push(`service_outbound_calls_last_hour{target="${call.target}"} ${call.total}`);
            lines.push(`service_outbound_calls_failed_last_hour{target="${call.target}"} ${call.failed}`);
            lines.push(`service_outbound_call_average_ms{target="${call.target}"} ${call.average_ms}`);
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
