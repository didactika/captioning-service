import type { PublishTransitionRequest } from "@resilientmq/core";

/** A row of the outbox as the claim of a batch returns it. */
export interface OutboxRow {
    /** The id of the row, which breaks ties of the order. */
    id: string;
    /** The id of the message. */
    messageId: string;
    /** Its type, `<namespace>.<name>`. */
    type: string | null;
    /** Its routing key. */
    routingKey: string | null;
    /** Its body. */
    payloadJson: unknown;
    /** Its AMQP properties. */
    propertiesJson: unknown;
    /** When a failed publication may be tried again; null for a message never tried. */
    nextAttemptAt: Date | null;
    /** When it was written. */
    createdAt: Date;
}

/** A publication confirmed by the broker, waiting to be written as published with the others of its batch. */
export interface PendingCompletion {
    /** The transition the publisher asked for. */
    request: PublishTransitionRequest;
    /** Answers whether the claim still held, so the row was written. */
    resolve: (written: boolean) => void;
    /** Fails the transition when the statement failed. */
    reject: (error: unknown) => void;
}
