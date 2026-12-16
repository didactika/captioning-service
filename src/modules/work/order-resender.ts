import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { activeClient } from "../../database/transaction-context";
import { EventOutbox } from "../events/event-outbox";
import type { ServiceEvent } from "../../types/events/event.types";

/**
 * Sends again an order this service sent on the bus, exactly as it was (the
 * same body, so the same `request.uuid`), read back from the outbox, where it
 * stays until `RETENTION_MESSAGE_DAYS`. The other service takes a repeated
 * `request.uuid` once: an order that never arrived is taken now, and one that
 * did changes nothing.
 */
@Injectable()
export class OrderResender {
    private readonly namespace: string;

    public constructor(
        config: ConfigService,
        private readonly outbox: EventOutbox,
    ) {
        this.namespace = config.getOrThrow<string>("EVENT_NAMESPACE");
    }

    /**
     * Sends an order again, in the transaction of the caller.
     *
     * @param receiver - The namespace of the service it is for.
     * @param name - The name of the order.
     * @param requestUuid - Its `request.uuid`.
     * @returns Whether the order was found and written again.
     */
    public async resend(receiver: string, name: "transcribe_media" | "translate_content", requestUuid: string): Promise<boolean> {
        const sent = await activeClient().resilientMqOutboxEvent.findFirst({
            where: { namespace: this.namespace, type: `${receiver}.${name}`, payloadJson: { path: ["request", "uuid"], equals: requestUuid } },
            orderBy: { createdAt: "desc" },
            select: { payloadJson: true },
        });

        if (!sent) return false;

        const { uuid: _uuid, fired_at: _firedAt, ...body } = sent.payloadJson as Record<string, unknown>;

        await this.outbox.record([{ name, namespace: receiver, body } as ServiceEvent]);

        return true;
    }
}
