/** The parts of the publisher of the messaging library a test reaches. */
export interface PublisherInternals {
    /** Its transport, whose connection is closed to open another. */
    queue: { forceClose: () => Promise<void> };
    /** Opens its connection. */
    ensureConnected: () => Promise<void>;
    /** Opens a new connection after a failed publication. */
    recoverConnection: () => Promise<void>;
    /** Whether its connection is open. */
    isConnected: () => boolean;
}
