/** What to replay from the dead-letter queue of the subscriber. */
export interface ReplayOptions {
    /** The most messages to replay. */
    readonly limit: number;
    /** Only the messages of this type; every type when left out. */
    readonly type?: string;
}

/** What a replay did. */
export interface ReplayReport {
    /** Messages sent back to the queue of the subscriber. */
    replayed: number;
    /** Messages of another type, left in the dead-letter queue. */
    left: number;
}
