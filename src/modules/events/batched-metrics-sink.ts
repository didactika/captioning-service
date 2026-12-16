import type { Prisma, PrismaClient } from "@prisma/client";
import type { MetricsSink, ResilienceMetricEvent } from "@resilientmq/core";
import { randomUUID } from "node:crypto";

/** The most metric events kept while they wait to be written; the oldest are dropped beyond it. */
const CAPACITY = 10_000;

/** The most metric events written by one statement. */
const BATCH = 500;

/** How long metric events wait to be written with others, in milliseconds. */
const LINGER_MS = 1000;

/**
 * Writes the metric events of the messaging library to `metric_events` in
 * batches.
 *
 * The buffered sink of the connector writes each event with its own `INSERT`,
 * so every message received or published cost two to four commits more: with
 * 450 captionings, 16 000 of the 94 000 commits of the service. Here the
 * events wait up to a second and are written by one statement per 500. They
 * stay what they are, facts about the bus that never take part in its
 * correctness: a write that fails drops its batch, and a process that stops
 * without its shutdown loses at most the last second.
 */
export class BatchedMetricsSink implements MetricsSink {
    private readonly waiting: ResilienceMetricEvent[] = [];

    private timer: NodeJS.Timeout | null = null;

    private writing: Promise<void> | null = null;

    /**
     * @param client - The database client.
     * @param namespace - The namespace the events are kept under.
     */
    public constructor(
        private readonly client: PrismaClient,
        private readonly namespace: string,
    ) {}

    /**
     * Keeps an event until the next write.
     *
     * @param event - The event.
     */
    public emit(event: ResilienceMetricEvent): void {
        if (this.waiting.length >= CAPACITY) this.waiting.shift();

        this.waiting.push(event);

        if (this.waiting.length >= BATCH) {
            void this.flush();

            return;
        }

        if (this.timer) return;

        this.timer = setTimeout(() => { void this.flush(); }, LINGER_MS);
        this.timer.unref?.();
    }

    /**
     * Writes every event kept, waiting for a write already on its way.
     *
     * @returns Resolves once nothing waits.
     */
    public async flush(): Promise<void> {
        if (this.timer) clearTimeout(this.timer);

        this.timer = null;

        while (this.writing) await this.writing;

        if (this.waiting.length === 0) return;

        this.writing = this.write(this.waiting.splice(0, BATCH)).finally(() => { this.writing = null; });
        await this.writing;

        if (this.waiting.length > 0) await this.flush();
    }

    /**
     * Writes one batch in one statement. A failed write drops the batch: the
     * metrics never hold up or fail the messages they describe.
     *
     * @param batch - The events.
     */
    private async write(batch: readonly ResilienceMetricEvent[]): Promise<void> {
        try {
            await this.client.resilientMqMetricEvent.createMany({
                data: batch.map((event) => ({
                    id: randomUUID(),
                    namespace: this.namespace,
                    name: event.name,
                    timestamp: new Date(event.timestamp),
                    ...(event.messageId !== undefined ? { messageId: event.messageId } : {}),
                    ...(event.serviceId !== undefined ? { serviceId: event.serviceId } : {}),
                    ...(event.instanceId !== undefined ? { instanceId: event.instanceId } : {}),
                    ...(event.attempt !== undefined ? { attempt: event.attempt } : {}),
                    ...(event.durationMs !== undefined ? { durationMs: Math.round(event.durationMs) } : {}),
                    ...(event.errorName !== undefined ? { errorName: event.errorName.slice(0, 255) } : {}),
                })) satisfies Prisma.ResilientMqMetricEventCreateManyInput[],
            });
        } catch {
            return;
        }
    }
}
