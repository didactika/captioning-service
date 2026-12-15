import type { DistributedPublisherEventStore, PublishTransitionRequest } from "@resilientmq/core";
import type { OutboxSettlementOptions } from "../../types/events/outbox-settlement.types";

/** What the messaging library says of a message that no queue is bound to. */
const UNROUTABLE = /returned as unroutable/;

/**
 * Settles the messages the broker returns for having no queue bound to their
 * routing key. The messaging library publishes every message as mandatory and
 * reports such a return as a failure it tries again every few seconds, for
 * ever, ahead of the messages that were never tried: a fact nobody listens to
 * would hold the whole outbox back.
 *
 * A fact of the service (`<namespace>.<name>`) is published whether or not
 * anybody listens, so one that comes back is settled as published. An order to
 * another service is different: its receiver has to take it, so it stays in
 * the outbox and is tried again every `orderRetryMs`.
 */
export class OutboxSettlement {
    /**
     * The store, settling what the broker returns.
     *
     * @param store - The outbox store of the connector.
     * @param options - The namespace of the service and the wait of its orders.
     * @returns A store that behaves as `store` in everything else.
     */
    public static over<T extends DistributedPublisherEventStore>(store: T, options: OutboxSettlementOptions): T {
        const settled = Object.create(store) as T;

        settled.releasePublishEvent = async (request: PublishTransitionRequest): Promise<boolean> => {
            if (!request.error || !UNROUTABLE.test(request.error.message)) return await store.releasePublishEvent(request);

            if (OutboxSettlement.isFact(request.event.type, options.namespace)) {
                const { error: _error, nextAttemptAt: _nextAttemptAt, ...published } = request;

                return await store.completePublishedEvent(published);
            }

            return await store.releasePublishEvent({ ...request, nextAttemptAt: request.now + options.orderRetryMs });
        };

        return settled;
    }

    /**
     * Whether a message is a fact of the service and not an order to another.
     *
     * @param type - The routing key of the message.
     * @param namespace - The namespace of the service.
     * @returns `true` for `<namespace>.<name>`.
     */
    private static isFact(type: string | undefined, namespace: string): boolean {
        return typeof type === "string" && type.startsWith(`${namespace}.`);
    }
}
