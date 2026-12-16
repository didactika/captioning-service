import { ResilientEventPublisher, type ResilientPublisherConfig } from "@resilientmq/core";

/**
 * The publisher of the messaging library, which reconnects only when its
 * connection is down.
 *
 * The library answers any failed publication by closing its connection and
 * opening a new one, before it tries the message once more. A message the
 * broker returns because no queue is bound to its routing key is such a
 * failure, although the connection is sound: every fact nobody listens to,
 * and every order to a service not deployed yet, tore the connection down,
 * failed every publication in flight on it with it, and left behind a socket
 * whose heartbeat timer then reported a timeout. With 450 captionings that
 * was 68 reconnections; with a catalogue announced whole it is one per
 * message, which is how an outbox gets stuck behind messages nobody listens
 * to. Here a failed publication on a connection that is still open is tried
 * again on the same connection, and the outbox settles what the broker
 * returned (see `OutboxSettlement`); a connection that went down is opened
 * again as before.
 */
export class SteadyEventPublisher extends ResilientEventPublisher {
    /**
     * @param config - The configuration of the library's publisher.
     */
    public constructor(config: ResilientPublisherConfig) {
        super(config);

        const self = this as unknown as { recoverConnection: () => Promise<void> };
        const recover = self.recoverConnection.bind(this);

        self.recoverConnection = async (): Promise<void> => {
            if (this.isConnected()) return;

            await recover();
        };
    }
}
