import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import DatabaseClock from "../../database/database-clock";
import { activeClient, getActiveTransaction, runTransaction } from "../../database/transaction-context";
import { EventTooLargeError } from "./event-too-large.error";
import { MessageSigner } from "./security/message-signer";
import type { ServiceEvent } from "../../types/events/event.types";

/**
 * Writes the facts of the service to the outbox, in the same transaction as the
 * change they tell about: a fact is published if and only if its change was
 * saved. The `publisher` process sends them to the broker.
 *
 * The type of a message is `<EVENT_NAMESPACE>.<name>` and is also its routing
 * key; an order to another service carries the namespace of that service
 * instead, and is still claimed and sent by this publisher. The body is the envelope (`uuid`, `fired_at`) followed by the domain
 * objects. Nothing is written when `EVENTS_ENABLED` is false: the service then
 * works with its API alone.
 *
 * {@link EventOutbox.record} refuses to write outside a transaction, so that no
 * caller can tell a change apart from the change itself; an alert that tells
 * of no change uses {@link EventOutbox.recordAlone}. `fired_at` is read from the
 * clock of the database: inside a transaction, the instant it started, the
 * same as the change it tells about.
 */
@Injectable()
export class EventOutbox {
    private readonly logger = new Logger(EventOutbox.name);

    public constructor(
        private readonly config: ConfigService,
        private readonly signer: MessageSigner,
    ) {}

    /**
     * Records facts, in the transaction of the change they tell about.
     *
     * @param events - The facts, with their name and their domain objects.
     * @param when - When they happened; now, by the clock of the database, when omitted.
     * @returns Resolves once they are in the outbox.
     * @throws Error when no transaction is open.
     * @throws EventTooLargeError when a message would be larger than `EVENT_MAX_BYTES`; nothing is written.
     */
    public async record(events: readonly ServiceEvent[], when?: Date): Promise<void> {
        if (!getActiveTransaction()) throw new Error("EventOutbox.record runs in the transaction of the change it tells about; a fact that stands alone uses recordAlone");
        if (events.length === 0 || !this.config.getOrThrow<boolean>("EVENTS_ENABLED")) return;

        const firedAt = when ?? await DatabaseClock.now();

        const namespace = this.config.getOrThrow<string>("EVENT_NAMESPACE");
        const limit = this.config.getOrThrow<number>("EVENT_MAX_BYTES");
        const rows: Prisma.ResilientMqOutboxEventCreateManyInput[] = events.map((event) => {
            const uuid = randomUUID();
            const type = `${"namespace" in event ? event.namespace : namespace}.${event.name}`;
            const payload = { uuid, fired_at: firedAt.toISOString(), ...event.body };
            const size = Buffer.byteLength(JSON.stringify(payload));

            if (size > limit) throw new EventTooLargeError(type, size, limit);

            return {
                namespace,
                messageId: uuid,
                type,
                routingKey: type,
                status: "PENDING_PUBLICATION",
                propertiesJson: {
                    type,
                    messageId: uuid,
                    timestamp: firedAt.getTime(),
                    deliveryMode: 2,
                    contentType: "application/json",
                    headers: { type, content_type: "application/json", ...this.signer.headersFor({ type, messageId: uuid, payload }) },
                },
                payloadJson: payload as Prisma.InputJsonValue,
            };
        });

        await activeClient().resilientMqOutboxEvent.createMany({ data: rows });
        this.logger.debug(`Recorded ${rows.length} events`);
    }

    /**
     * Records facts that tell of no change of this service, such as an alert, in a transaction of their own.
     *
     * @param events - The facts.
     * @returns Resolves once they are in the outbox.
     */
    public async recordAlone(events: readonly ServiceEvent[]): Promise<void> {
        await runTransaction(async () => await this.record(events));
    }
}
