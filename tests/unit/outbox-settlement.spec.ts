import { AmqpQueue, type DistributedPublisherEventStore, type EventMessage, type PublishTransitionRequest } from "@resilientmq/core";
import { describe, expect, it, vi } from "vitest";
import { OutboxSettlement } from "../../src/modules/events/outbox-settlement";

const NAMESPACE = "captioning";
const NOW = Date.parse("2099-01-01T00:00:00.000Z");

function request(type: string, error: Error): PublishTransitionRequest {
    const event: EventMessage = { messageId: "6b0f6c3e-2d1a-4f0e-9a51-1f2e3d4c5b6a", type, payload: {} };

    return { event, fencingToken: "1", serviceId: "service", instanceId: "instance", now: NOW, nextAttemptAt: NOW + 5000, error };
}

function stores(): { inner: DistributedPublisherEventStore; settled: DistributedPublisherEventStore } {
    const inner = {
        completePublishedEvent: vi.fn(async () => true),
        releasePublishEvent: vi.fn(async () => true),
        claimPendingEvents: vi.fn(async () => []),
    } as unknown as DistributedPublisherEventStore;

    return { inner, settled: OutboxSettlement.over(inner, { namespace: NAMESPACE, orderRetryMs: 60_000 }) };
}

/**
 * The error the messaging library gives for a message no queue is bound to,
 * taken from the library itself so that a change of its wording fails here.
 */
function unroutable(): Error {
    const queue = new AmqpQueue("amqp://broker.example.org") as unknown as {
        pendingPublications: Map<string, (error?: Error) => void>;
        handleReturnedMessage: (message: object) => void;
    };
    let returned: Error | undefined;

    queue.pendingPublications.set("publication", (error) => { returned = error; });
    queue.handleReturnedMessage({ properties: { messageId: "6b0f6c3e-2d1a-4f0e-9a51-1f2e3d4c5b6a", headers: { "x-resilientmq-publication-id": "publication" } } });

    if (!returned) throw new Error("the library returned no error");

    return returned;
}

describe("how the outbox settles what the broker returns", () => {
    it("takes a fact nobody listens to as published, so it never comes back", async () => {
        const { inner, settled } = stores();

        await expect(settled.releasePublishEvent(request(`${NAMESPACE}.captioning_started`, unroutable()))).resolves.toBe(true);

        expect(inner.completePublishedEvent).toHaveBeenCalledWith(expect.objectContaining({ now: NOW }));
        expect(inner.completePublishedEvent).toHaveBeenCalledWith(expect.not.objectContaining({ error: expect.anything() }));
        expect(inner.releasePublishEvent).not.toHaveBeenCalled();
    });

    it("keeps an order whose receiver has no queue yet, and tries it again later than a broker error", async () => {
        const { inner, settled } = stores();

        await settled.releasePublishEvent(request("another-service.some_order", unroutable()));

        expect(inner.completePublishedEvent).not.toHaveBeenCalled();
        expect(inner.releasePublishEvent).toHaveBeenCalledWith(expect.objectContaining({ nextAttemptAt: NOW + 60_000 }));
    });

    it("gives up an order nobody takes once it was tried OUTBOX_ORDER_MAX_ATTEMPTS times", async () => {
        const inner = { completePublishedEvent: vi.fn(async () => true), releasePublishEvent: vi.fn(async () => true) } as unknown as DistributedPublisherEventStore;
        const giveUp = vi.fn(async () => true);
        const capped = (attempts: number): DistributedPublisherEventStore => OutboxSettlement.over(inner, { namespace: NAMESPACE, orderRetryMs: 60_000, orderMaxAttempts: 3, attemptsOf: async () => attempts, giveUp });

        await capped(2).releasePublishEvent(request("another-service.some_order", unroutable()));

        expect(giveUp).not.toHaveBeenCalled();
        expect(inner.releasePublishEvent).toHaveBeenCalledOnce();

        await capped(3).releasePublishEvent(request("another-service.some_order", unroutable()));

        expect(giveUp).toHaveBeenCalledOnce();
        expect(inner.releasePublishEvent).toHaveBeenCalledOnce();
    });

    it("leaves every other failure as the library reports it", async () => {
        const { inner, settled } = stores();
        const failed = request(`${NAMESPACE}.captioning_started`, new Error("[AMQP] Publisher confirm timed out"));

        await settled.releasePublishEvent(failed);

        expect(inner.releasePublishEvent).toHaveBeenCalledWith(failed);
        expect(inner.completePublishedEvent).not.toHaveBeenCalled();
    });

    it("passes everything else to the store it wraps", async () => {
        const { inner, settled } = stores();

        await settled.claimPendingEvents({ serviceId: "service", instanceId: "instance", limit: 10, leaseDurationMs: 1000, now: NOW });

        expect(inner.claimPendingEvents).toHaveBeenCalledOnce();
    });
});
