import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { activeClient } from "../../database/transaction-context";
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
 */
@Injectable()
export class EventOutbox {
    private readonly logger = new Logger(EventOutbox.name);

    public constructor(
        private readonly config: ConfigService,
        private readonly signer: MessageSigner,
    ) {}

    /**
     * Records facts.
     *
     * @param events - The facts, with their name and their domain objects.
     * @param firedAt - When they happened; now when omitted.
     * @returns Resolves once they are in the outbox.
     */
    public async record(events: readonly ServiceEvent[], firedAt: Date = new Date()): Promise<void> {
        if (events.length === 0 || !this.config.getOrThrow<boolean>("EVENTS_ENABLED")) return;

        const namespace = this.config.getOrThrow<string>("EVENT_NAMESPACE");
        const limit = this.config.getOrThrow<number>("EVENT_MAX_BYTES");
        const rows: Prisma.ResilientMqOutboxEventCreateManyInput[] = events.map((event) => {
            const uuid = randomUUID();
            const type = `${"namespace" in event ? event.namespace : namespace}.${event.name}`;
            const payload = { uuid, fired_at: firedAt.toISOString(), ...event.body };
            const size = Buffer.byteLength(JSON.stringify(payload));

            if (size > limit) throw new Error(`The event ${type} takes ${size} bytes, over EVENT_MAX_BYTES (${limit})`);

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
}
