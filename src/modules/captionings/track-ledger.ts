import { Injectable } from "@nestjs/common";
import { TrackStatus, type Captioning } from "@prisma/client";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { EventOutbox } from "../events/event-outbox";
import { CaptioningLedger } from "./captioning-ledger";

/**
 * Ends the publication of a track, whether the file manager stored it through
 * its API or answered an order on the bus: the track becomes stored (or kept,
 * when a caption put there by a person stays), its content is forgotten,
 * `caption_published` is written and the captioning closes when it was the
 * last track. A second answer for the same track changes nothing.
 */
@Injectable()
export class TrackLedger {
    public constructor(
        private readonly ledger: CaptioningLedger,
        private readonly outbox: EventOutbox,
    ) {}

    /**
     * Ends the publication of a track.
     *
     * @param captioning - The captioning.
     * @param language - The language of the track.
     * @param key - The key of the attachment.
     * @param kept - Whether the caption of a person was kept instead.
     * @returns Whether the track was waiting for it.
     */
    public async published(captioning: Captioning, language: string, key: string, kept: boolean): Promise<boolean> {
        return await runTransaction(async () => {
            const { count } = await activeClient().track.updateMany({
                where: { captioningUuid: captioning.uuid, language, status: TrackStatus.READY },
                data: { status: kept ? TrackStatus.KEPT : TrackStatus.STORED, content: null, key, storedAt: new Date() },
            });

            if (count === 0) return false;

            const track = await activeClient().track.findUniqueOrThrow({ where: { captioningUuid_language: { captioningUuid: captioning.uuid, language } } });

            await this.outbox.record([{
                name: "caption_published",
                body: { captioning: CaptioningLedger.referenceOf(captioning), file: { uuid: captioning.fileUuid }, track: { language, kind: track.kind, key, status: kept ? "kept" : "stored" } },
            }]);
            await this.ledger.closeIfDone(captioning.uuid);

            return true;
        });
    }
}
