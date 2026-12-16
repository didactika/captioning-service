import type { PublishTransitionRequest } from "@resilientmq/core";

/** How the outbox settles the messages the broker returns for having no queue bound to their routing key. */
export interface OutboxSettlementOptions {
    /** The namespace of the facts of the service: `<namespace>.<name>` is a fact, anything else an order to another service. */
    namespace: string;
    /** How long an order whose receiver has no queue yet waits before it is tried again, in milliseconds. */
    orderRetryMs: number;
    /** How many times such an order is tried before it is given up; unlimited when left out. */
    orderMaxAttempts?: number;
    /** How many times the outbox has tried a message, by its id. */
    attemptsOf?: (messageId: string) => Promise<number>;
    /** Gives up an order nobody took, under the lease of the publisher, so that the worker fails the captioning it was for. */
    giveUp?: (request: PublishTransitionRequest) => Promise<boolean>;
}
