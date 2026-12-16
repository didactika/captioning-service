import type { ConsumeClaimRequest, ConsumeClaimResult, ConsumerEventStore, ConsumeTransitionRequest, EventConsumeStatus, EventMessage, EventPublishStatus } from "@resilientmq/core";
import StorableText from "../../shared/utils/storable-text.utils";

/**
 * The inbox of the subscriber, which keeps every message it takes as JSON
 * before its handler runs. PostgreSQL refuses to store a NUL character or
 * broken UTF-16, and the library answers a message it could not record by
 * putting it back in the queue: one such message would come back for ever.
 * This store records a copy of the message in which those characters are
 * written as U+FFFD, in its payload, its properties, its id, its type and its
 * routing key, and in the error a transition records, so the message is
 * recorded once and its handler answers it or sets it aside. The handler
 * always reads the message as it came, so that its signature is checked on
 * what was signed.
 */
export class StorableInbox implements ConsumerEventStore {
    /**
     * @param store - The inbox store of the connector.
     */
    public constructor(private readonly store: ConsumerEventStore) {}

    /**
     * The copy of a message the inbox records.
     *
     * @param event - The message.
     * @returns The message, or a copy that can be stored.
     */
    public static recordOf(event: EventMessage): EventMessage {
        const texts = [event.messageId, event.type ?? "", event.routingKey ?? ""];

        if (texts.every((text) => StorableText.is(text)) && StorableText.within(event.payload) && StorableText.within(event.properties ?? null)) return event;

        return {
            ...event,
            messageId: StorableText.cleaned(event.messageId),
            ...(event.type !== undefined ? { type: StorableText.cleaned(event.type) } : {}),
            ...(event.routingKey !== undefined ? { routingKey: StorableText.cleaned(event.routingKey) } : {}),
            payload: StorableText.cleaned(event.payload),
            ...(event.properties ? { properties: StorableText.cleaned(event.properties) } : {}),
        };
    }

    /** @inheritdoc */
    public async claimConsumeEvent(request: ConsumeClaimRequest): Promise<ConsumeClaimResult> {
        return await this.store.claimConsumeEvent({ ...request, event: StorableInbox.recordOf(request.event) });
    }

    /** @inheritdoc */
    public async transitionConsumeEvent(request: ConsumeTransitionRequest): Promise<boolean> {
        return await this.store.transitionConsumeEvent({ ...request, event: StorableInbox.recordOf(request.event), ...(request.error ? { error: StorableInbox.errorOf(request.error) } : {}) });
    }

    /** @inheritdoc */
    public async saveEvent(event: EventMessage): Promise<void> {
        await this.store.saveEvent(StorableInbox.recordOf(event));
    }

    /** @inheritdoc */
    public async updateEventStatus(event: EventMessage, status: EventConsumeStatus | EventPublishStatus): Promise<void> {
        await this.store.updateEventStatus(StorableInbox.recordOf(event), status);
    }

    /** @inheritdoc */
    public async getEvent(event: EventMessage): Promise<EventMessage | null> {
        return await this.store.getEvent(StorableInbox.recordOf(event));
    }

    /** @inheritdoc */
    public async deleteEvent(event: EventMessage): Promise<void> {
        await this.store.deleteEvent(StorableInbox.recordOf(event));
    }

    /**
     * The error a transition records, with its texts made storable: its
     * message may quote what a sender wrote, such as the key it signed with.
     *
     * @param error - The error.
     * @returns The error, or a copy that can be stored.
     */
    private static errorOf(error: Error): Error {
        if (StorableText.is(error.name) && StorableText.is(error.message) && StorableText.is(error.stack ?? "")) return error;

        const copy = new Error(StorableText.cleaned(error.message));

        copy.name = StorableText.cleaned(error.name);
        copy.stack = error.stack === undefined ? undefined : StorableText.cleaned(error.stack);

        return copy;
    }
}
