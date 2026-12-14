/** How the outbox settles the messages the broker returns for having no queue bound to their routing key. */
export interface OutboxSettlementOptions {
    /** The namespace of the facts of the service: `<namespace>.<name>` is a fact, anything else an order to another service. */
    namespace: string;
    /** How long an order whose receiver has no queue yet waits before it is tried again, in milliseconds. */
    orderRetryMs: number;
}
