import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CaptioningStatus, Prisma, ProcessType, TrackStatus, type Captioning } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { CaptioningLedger, QUEUE_PRIORITY, TIMED_STATUSES, TRANSCRIPTION_STATUSES, TRANSLATION_STATUSES } from "../captionings/captioning-ledger";
import Failures from "../captionings/failures";
import { UNDELIVERED_STATUS as UNDELIVERED } from "../events/undelivered-orders";
import { ProcessQueueService } from "../queue/process-queue.service";
import { FileManagerOrders } from "../work/file-manager-orders";
import { OrderResender } from "../work/order-resender";
import type { FailureStage } from "../../types/captionings/failure.types";
import type { SweepReport } from "../../types/work/sweep.types";

/** How many captionings one sweep looks at, per kind. */
const BATCH = 100;


/** The outbox status of an undelivered order once the captioning it was for was told. */
export const ABANDONED = "ABANDONED";

/**
 * Keeps every captioning moving, run by the worker every `SWEEP_INTERVAL_MS`
 * and safe on several replicas (every change goes through the ledger, which
 * locks the row and checks it again):
 *
 * - **Deadlines.** A captioning past its `deadline_at` gets the order of its
 *   stage once more (the same request, read back from the outbox on the bus;
 *   its poll or its job queued again otherwise; the translation of a
 *   language asked for again by its `RETRANSLATION`) and a new deadline; past the
 *   second, it times out with `<stage>_timeout`. A captioning in
 *   `needs_review` has no deadline and is never looked at: it waits for a
 *   person as long as it takes.
 * - **Parts.** A captioning whose result has every part but whose status did
 *   not move, which two deliveries at once could once cause, moves now.
 * - **Undelivered orders.** An order the publisher gave up on, because no
 *   queue took its routing key, fails the stage it was for with
 *   `<stage>_order_undelivered`; a `revoke_read_grant` nobody took changes no
 *   captioning (it had ended) and is only logged: the grant expires by itself.
 */
@Injectable()
export class CaptioningSweeper {
    private readonly logger = new Logger(CaptioningSweeper.name);

    private readonly transport: "bus" | "api" | "both";

    private readonly fileManagerByBus: boolean;

    private readonly namespaces: { transcription: string; translation: string; fileManager: string; own: string };

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
        private readonly ledger: CaptioningLedger,
        private readonly queue: ProcessQueueService,
        private readonly resender: OrderResender,
        private readonly fileManager: FileManagerOrders,
    ) {
        this.transport = config.getOrThrow<"bus" | "api" | "both">("SERVICES_TRANSPORT");
        this.fileManagerByBus = config.getOrThrow<string>("FILE_MANAGER_TRANSPORT") === "bus";
        this.namespaces = {
            transcription: config.getOrThrow<string>("TRANSCRIPTION_EVENT_NAMESPACE"),
            translation: config.getOrThrow<string>("TRANSLATION_EVENT_NAMESPACE"),
            fileManager: config.getOrThrow<string>("FILE_MANAGER_EVENT_NAMESPACE"),
            own: config.getOrThrow<string>("EVENT_NAMESPACE"),
        };
    }

    /**
     * One sweep.
     *
     * @returns How many captionings each part of the sweep moved.
     */
    public async sweep(): Promise<SweepReport> {
        const report: SweepReport = { resent: 0, timedOut: 0, reconciled: 0, undelivered: 0 };

        for (const uuid of await this.pastDeadline()) {
            const outcome = await this.ledger.deadlinePassed(uuid, async (captioning) => await this.resend(captioning));

            if (outcome === "resent") report.resent += 1;
            if (outcome === "timed_out") report.timedOut += 1;
        }

        for (const { uuid, origin } of await this.completeParts()) if (await this.ledger.partsReconciled(uuid, origin)) report.reconciled += 1;

        report.undelivered = await this.undelivered();

        if (Object.values(report).some((count) => count > 0)) this.logger.log(`Swept: ${JSON.stringify(report)}`);

        return report;
    }

    /**
     * The captionings past their deadline, never one that waits for a review. Raw SQL because the deadline is
     * compared with the clock of the database, which wrote it.
     *
     * @returns Their uuids, the most overdue first.
     */
    private async pastDeadline(): Promise<string[]> {
        const rows = await this.prisma.$queryRaw<{ uuid: string }[]>(Prisma.sql`
            SELECT "uuid" FROM "captioning"."captioning"
            WHERE "deadline_at" <= now()
              AND "status"::text IN (${Prisma.join(TIMED_STATUSES.map((status) => Prisma.sql`${status}`))})
            ORDER BY "deadline_at"
            LIMIT ${BATCH}`);

        return rows.map((row) => row.uuid);
    }

    /**
     * The results whose parts are all kept while their captioning has not
     * moved for a minute. Raw SQL because the parts are counted per result
     * against the count they carry, a grouping Prisma cannot express.
     *
     * @returns The captioning and the origin of each.
     */
    private async completeParts(): Promise<{ uuid: string; origin: string }[]> {
        return await this.prisma.$queryRaw<{ uuid: string; origin: string }[]>(Prisma.sql`
            SELECT "part"."captioning_uuid"::text AS "uuid", "part"."origin"
            FROM "captioning"."result_part" AS "part"
            JOIN "captioning"."captioning" AS "captioning" ON "captioning"."uuid" = "part"."captioning_uuid"
            WHERE "captioning"."status"::text IN (${Prisma.join([...TRANSCRIPTION_STATUSES, ...TRANSLATION_STATUSES].map((status) => Prisma.sql`${status}`))})
              AND "captioning"."updated_at" < now() - interval '1 minute'
              AND ("part"."origin" = 'transcription' OR "part"."origin" LIKE 'translation:%')
            GROUP BY 1, 2
            HAVING count(*) >= max("part"."count")
            LIMIT ${BATCH}`);
    }

    /**
     * Sends again what the stage of a captioning waits for. Runs in the
     * transaction of the ledger.
     *
     * @param captioning - The captioning past its deadline.
     */
    private async resend(captioning: Captioning): Promise<void> {
        const priority = { priority: QUEUE_PRIORITY[captioning.priority] };
        const uuid = captioning.uuid;

        if (captioning.status === CaptioningStatus.WAITING) {
            if (captioning.waitingOn === "file_manager.read_grant" && this.fileManagerByBus) await this.fileManager.askGrant(uuid, captioning.fileUuid);
            else await this.queue.enqueue(ProcessType.CAPTIONING_START, { captioningUuid: uuid }, priority);

            return;
        }

        if (TRANSCRIPTION_STATUSES.includes(captioning.status)) {
            if (captioning.waitingOn === "transcription.media") {
                await this.queue.enqueue(ProcessType.MEDIA_PROVISION, { captioningUuid: uuid }, priority);

                return;
            }

            if (this.transport !== "api" && captioning.transcriptionUuid) await this.resender.resend(this.namespaces.transcription, "transcribe_media", captioning.transcriptionUuid);
            if (this.transport !== "bus") await this.queue.enqueue(ProcessType.TRANSCRIPTION_POLL, { captioningUuid: uuid }, priority);

            return;
        }

        if (captioning.status === CaptioningStatus.TRANSCRIBED) {
            await this.queue.enqueue(ProcessType.TRANSCRIPT_READY, { captioningUuid: uuid }, priority);

            return;
        }

        if (TRANSLATION_STATUSES.includes(captioning.status)) {
            const retried = await activeClient().track.findMany({ where: { captioningUuid: uuid, status: TrackStatus.PENDING, NOT: { translationUuid: captioning.translationUuid } }, select: { language: true } });

            if (this.transport !== "api" && captioning.translationUuid && !captioning.translationDone) await this.resender.resend(this.namespaces.translation, "translate_content", captioning.translationUuid);
            if (this.transport !== "bus") await this.queue.enqueue(ProcessType.TRANSLATION_POLL, { captioningUuid: uuid }, priority);

            for (const track of retried) await this.queue.enqueue(ProcessType.RETRANSLATION, { captioningUuid: uuid, language: track.language }, priority);
        }

        const open = await activeClient().track.findMany({ where: { captioningUuid: uuid, status: { in: [TrackStatus.READY, TrackStatus.STORING] } }, select: { language: true } });

        for (const track of open) await this.queue.enqueue(ProcessType.TRACK_PUBLICATION, { captioningUuid: uuid, language: track.language }, priority);
    }

    /**
     * Fails the stages whose orders the publisher gave up on, each once.
     *
     * @returns How many orders were settled.
     */
    private async undelivered(): Promise<number> {
        const rows = await this.prisma.resilientMqOutboxEvent.findMany({ where: { namespace: this.namespaces.own, status: UNDELIVERED }, select: { id: true, type: true, payloadJson: true }, take: BATCH });
        let settled = 0;

        for (const row of rows) {
            const done = await runTransaction(async () => {
                const { count } = await activeClient().resilientMqOutboxEvent.updateMany({ where: { id: row.id, status: UNDELIVERED }, data: { status: ABANDONED } });

                if (count === 0) return false;

                await this.abandon(row.type ?? "", row.payloadJson as { request?: { uuid?: string; reference?: string } });

                return true;
            });

            if (done) settled += 1;
        }

        return settled;
    }

    /**
     * Tells a captioning that an order of its stage was never delivered.
     *
     * @param type - The type of the order.
     * @param payload - Its body.
     * @param payload.request - Its request: the captioning, or one of its tracks, in `reference`.
     */
    private async abandon(type: string, payload: { request?: { uuid?: string; reference?: string } }): Promise<void> {
        const reference = payload.request?.reference ?? "";
        const failure = (stage: FailureStage): ReturnType<typeof Failures.of> => Failures.of(stage, "order_undelivered", `No service took the order ${type}: no queue is bound to its routing key.`);

        switch (type) {
            case `${this.namespaces.transcription}.transcribe_media`:
                await this.ledger.stageFailed(reference, failure("transcription"));

                return;
            case `${this.namespaces.transcription}.provide_media`: {
                const captioning = await activeClient().captioning.findFirst({ where: { transcriptionUuid: payload.request?.uuid ?? "" }, select: { uuid: true } });

                if (captioning) await this.ledger.stageFailed(captioning.uuid, failure("transcription"));

                return;
            }
            case `${this.namespaces.translation}.translate_content`: {
                const requestUuid = payload.request?.uuid ?? "";
                const retried = await activeClient().track.findFirst({ where: { translationUuid: requestUuid, captioning: { translationUuid: { not: requestUuid } } }, select: { captioningUuid: true } });

                if (retried) await this.ledger.translationFailed(requestUuid, null, failure("translation"));
                else await this.ledger.stageFailed(reference, failure("translation"));

                return;
            }
            case `${this.namespaces.fileManager}.issue_read_grant`:
                await this.ledger.stageFailed(reference, failure("file_manager"));

                return;
            case `${this.namespaces.fileManager}.revoke_read_grant`:
                this.logger.warn(`No service took the order revoke_read_grant of the captioning ${reference}: is FILE_MANAGER_REVOKES_BY_BUS on while the file manager does not take that order yet?`);

                return;
            case `${this.namespaces.fileManager}.store_attachment`: {
                const [captioningUuid, language] = reference.split(":");

                if (captioningUuid && language) await this.ledger.trackFailed(captioningUuid, language, failure("publication"));

                return;
            }
            default:
                return;
        }
    }
}
