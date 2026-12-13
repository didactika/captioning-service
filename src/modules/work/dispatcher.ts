import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ProcessType } from "@prisma/client";
import { TranscriptionClient } from "../clients/transcription.client";
import { TranslationClient } from "../clients/translation.client";
import { QUEUE_PRIORITY } from "../captionings/captionings.service";
import { EventOutbox } from "../events/event-outbox";
import { FieldSealer } from "../events/security/field-sealer";
import { ProcessQueueService } from "../queue/process-queue.service";
import type { Order } from "../../types/work/dispatcher.types";

/**
 * Sends work to transcription and translation the way `SERVICES_TRANSPORT`
 * says: `bus` writes the order to the outbox, `api` calls their API and
 * queues a poll, `both` writes the order and queues a poll after
 * `POLL_FALLBACK_MS`, in case no event arrives. On the bus, the address of
 * the medium is sealed for transcription when its key is known.
 */
@Injectable()
export class Dispatcher {
    private readonly transport: "bus" | "api" | "both";

    private readonly namespaces: { transcription: string; translation: string };

    private readonly pollMs: number;

    private readonly fallbackMs: number;

    public constructor(
        config: ConfigService,
        private readonly outbox: EventOutbox,
        private readonly queue: ProcessQueueService,
        private readonly transcription: TranscriptionClient,
        private readonly translation: TranslationClient,
        private readonly sealer: FieldSealer,
    ) {
        this.transport = config.getOrThrow<"bus" | "api" | "both">("SERVICES_TRANSPORT");
        this.namespaces = { transcription: config.getOrThrow<string>("TRANSCRIPTION_EVENT_NAMESPACE"), translation: config.getOrThrow<string>("TRANSLATION_EVENT_NAMESPACE") };
        this.pollMs = config.getOrThrow<number>("POLL_INTERVAL_MS");
        this.fallbackMs = config.getOrThrow<number>("POLL_FALLBACK_MS");
    }

    /**
     * Calls the API of the other service, when the transport says so. Done
     * before the transaction that records the order, so that a failed call
     * changes nothing.
     *
     * @param order - What to send.
     */
    public async callApi(order: Omit<Order, "namespace">): Promise<void> {
        if (this.transport !== "api") return;
        if (order.name === "transcribe_media") await this.transcription.submit(order.body);
        else await this.translation.submit(order.body);
    }

    /**
     * Records the order in the outbox, when the transport says so, and queues
     * the poll of its result. Runs in the transaction of the caller.
     *
     * @param order - What to send.
     * @param captioningUuid - The captioning it is for.
     * @param priority - Its priority.
     */
    public async record(order: Omit<Order, "namespace">, captioningUuid: string, priority: string): Promise<void> {
        if (this.transport !== "api") {
            const namespace = order.name === "transcribe_media" ? this.namespaces.transcription : this.namespaces.translation;
            const sealed = "media" in order.body
                ? { ...order, body: { ...order.body, media: { ...order.body.media, url: this.sealer.seal(order.body.media.url, namespace, `${namespace}.transcribe_media`, "media.url") } } }
                : order;

            await this.outbox.record([{ ...sealed, namespace } as Order]);
        }

        if (this.transport === "bus") return;

        const poll = order.name === "transcribe_media" ? ProcessType.TRANSCRIPTION_POLL : ProcessType.TRANSLATION_POLL;

        await this.queue.enqueue(poll, { captioningUuid }, { priority: QUEUE_PRIORITY[priority], availableAt: new Date(Date.now() + (this.transport === "api" ? this.pollMs : this.fallbackMs)) });
    }

    /**
     * How long a poll waits before asking again.
     *
     * @returns Milliseconds.
     */
    public get pollIntervalMs(): number {
        return this.pollMs;
    }
}
