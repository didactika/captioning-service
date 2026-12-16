import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ProcessType } from "@prisma/client";
import DatabaseClock from "../../database/database-clock";
import { TranscriptionClient } from "../clients/transcription.client";
import { TranslationClient } from "../clients/translation.client";
import { QUEUE_PRIORITY } from "../captionings/captioning-ledger";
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

    private readonly pollMaxMs: number;

    private readonly onDemand: boolean;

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
        this.pollMaxMs = Math.max(this.pollMs, config.getOrThrow<number>("POLL_MAX_INTERVAL_MS"));
        this.onDemand = this.transport !== "api" && config.getOrThrow<boolean>("TRANSCRIPTION_MEDIA_ON_DEMAND");
    }

    /**
     * Calls the API of the other service, when the transport says so. Done
     * after the `request.uuid` was written and before the transaction that
     * records the order, so that a failed call changes nothing and a call
     * repeated sends the same `request.uuid`, which the other service takes once.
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
            const sealed = "media" in order.body && order.body.media.url
                ? { ...order, body: { ...order.body, media: { ...order.body.media, url: this.sealer.seal(order.body.media.url, namespace, `${namespace}.transcribe_media`, "media.url") } } }
                : order;

            await this.outbox.record([{ ...sealed, namespace } as Order]);
        }

        if (this.transport === "bus") return;

        const poll = order.name === "transcribe_media" ? ProcessType.TRANSCRIPTION_POLL : ProcessType.TRANSLATION_POLL;

        await this.queue.enqueue(poll, { captioningUuid }, { priority: QUEUE_PRIORITY[priority], availableAt: await DatabaseClock.after(this.transport === "api" ? this.pollMs : this.fallbackMs) });
    }

    /**
     * Whether the transcription is ordered without the address of the medium,
     * which the transcription service asks for with `media_requested` when its
     * turn comes: only by the bus, and only with `TRANSCRIPTION_MEDIA_ON_DEMAND`.
     *
     * @returns Whether the medium is given on demand.
     */
    public get mediaOnDemand(): boolean {
        return this.onDemand;
    }

    /**
     * Gives the transcription service the address of the medium it asked for,
     * with `provide_media`, sealed for it when its key is known. Runs in the
     * transaction of the caller.
     *
     * @param transcriptionUuid - The `request.uuid` of the transcription.
     * @param url - The address of the read grant.
     */
    public async provideMedia(transcriptionUuid: string, url: string): Promise<void> {
        const namespace = this.namespaces.transcription;

        await this.outbox.record([{ name: "provide_media", namespace, body: { request: { uuid: transcriptionUuid }, media: { url: this.sealer.seal(url, namespace, `${namespace}.provide_media`, "media.url") } } }]);
    }

    /**
     * How long a poll waits before asking again: `POLL_INTERVAL_MS` while the
     * remote work is young, a tenth of its age once it is older, up to
     * `POLL_MAX_INTERVAL_MS`, so that work that waits for hours in a long
     * queue is not asked about every few seconds.
     *
     * @param since - When the other service took the work, as it tells it; unknown when absent.
     * @returns Milliseconds.
     */
    public pollDelayMs(since?: string | null): number {
        const taken = since ? Date.parse(since) : Number.NaN;

        if (Number.isNaN(taken)) return this.pollMs;

        return Math.min(this.pollMaxMs, Math.max(this.pollMs, Math.round((Date.now() - taken) / 10)));
    }
}
