import type { ConsumeClaimRequest, ConsumerEventStore, ConsumeTransitionRequest, EventMessage } from "@resilientmq/core";
import { describe, expect, it } from "vitest";
import { StorableInbox } from "../../src/modules/events/storable-inbox";

describe("the storable inbox", () => {
    const claimed: ConsumeClaimRequest[] = [];
    const transitions: ConsumeTransitionRequest[] = [];
    const store = {
        claimConsumeEvent: async (request: ConsumeClaimRequest) => {
            claimed.push(request);

            return { outcome: "claimed", fencingToken: "x" };
        },
        transitionConsumeEvent: async (request: ConsumeTransitionRequest) => {
            transitions.push(request);

            return true;
        },
    } as unknown as ConsumerEventStore;
    const inbox = new StorableInbox(store);

    it("records a copy without NUL or halves of surrogate pairs, and leaves a clean message as it came", async () => {
        const clean: EventMessage = { messageId: "6b0f6c3e-2d1a-4f0e-9a51-1f2e3d4c5b6a", type: "example.order", payload: { text: "Hola 😀" } };
        const dirty: EventMessage = { messageId: "id-\u0000", type: "example.order", routingKey: "example.order", payload: { ["k\u0000"]: ["\ud800", "a\u0000b"] }, properties: { headers: { "x-signature-key": "\udc00" } } };

        expect(StorableInbox.recordOf(clean)).toBe(clean);
        expect(StorableInbox.recordOf(dirty)).toEqual({ ...dirty, messageId: "id-�", payload: { ["k�"]: ["�", "a�b"] }, properties: { headers: { "x-signature-key": "�" } } });

        await inbox.claimConsumeEvent({ event: dirty } as unknown as ConsumeClaimRequest);
        await inbox.transitionConsumeEvent({ event: dirty, error: new Error("Rejected: it is signed by an unknown key (\u0000)") } as unknown as ConsumeTransitionRequest);

        expect(claimed.at(-1)!.event.messageId).toBe("id-�");
        expect(transitions.at(-1)!.event.messageId).toBe("id-�");
        expect(transitions.at(-1)!.error!.message).toBe("Rejected: it is signed by an unknown key (�)");
        expect(dirty.messageId).toBe("id-\u0000");
    });
});
