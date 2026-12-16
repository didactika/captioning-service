import type { DistributedPublisherEventStore } from "@resilientmq/core";
import { describe, expect, it, vi } from "vitest";
import { SteadyEventPublisher } from "../../src/modules/events/steady-event-publisher";
import type { PublisherInternals as Internals } from "../support/types/publisher-internals.types";

/** An outbox that is never used: the publisher only checks that it has every method. */
const STORE = Object.fromEntries(["saveEvent", "saveEventIfNotExists", "getEvent", "updateEventStatus", "deleteEvent", "claimPublishEvent", "claimPendingEvents", "completePublishedEvent", "releasePublishEvent"].map((name) => [name, vi.fn()])) as unknown as DistributedPublisherEventStore;

/**
 * A publisher whose connection is open or not, as the test says, and that
 * never reaches a broker.
 *
 * @param connected - Whether its connection is open.
 * @returns The publisher and the spy on the closing of its connection.
 */
function publisher(connected: boolean): { internals: Internals; closed: ReturnType<typeof vi.fn> } {
    const created = new SteadyEventPublisher({ connection: "amqp://broker.example.org", exchange: { name: "events", type: "topic" }, instantPublish: false, store: STORE });
    const internals = created as unknown as Internals;
    const closed = vi.fn(async () => { await Promise.resolve(); });

    internals.queue.forceClose = closed;
    internals.ensureConnected = async () => { await Promise.resolve(); };
    internals.isConnected = () => connected;

    return { internals, closed };
}

describe("the publisher", () => {
    it("keeps an open connection when a publication failed on it, such as a message no queue is bound to", async () => {
        const { internals, closed } = publisher(true);

        await internals.recoverConnection();

        expect(closed).not.toHaveBeenCalled();
    });

    it("opens a new connection when the one it had went down", async () => {
        const { internals, closed } = publisher(false);

        await internals.recoverConnection();

        expect(closed).toHaveBeenCalledOnce();
    });
});
