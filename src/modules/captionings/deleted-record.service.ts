import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma } from "@prisma/client";
import { activeClient } from "../../database/transaction-context";

/**
 * The marks the deletions of mirrored records leave in
 * `operations.deleted_record`. A deletion can reach the service before the
 * creation or the change it followed; the deletion takes the row, and with
 * it the `fired_at` it was written with, so the older event would find
 * nothing to compare with and write the record back. The mark outlives the
 * row for `DELETED_RECORD_RETENTION_MS` and stops it; the retention sweeps it
 * once it expires.
 */
@Injectable()
export class DeletedRecordService {
    private readonly retentionMs: number;

    public constructor(config: ConfigService) {
        this.retentionMs = config.getOrThrow<number>("DELETED_RECORD_RETENTION_MS");
    }

    /**
     * Marks a record deleted, whether or not a row was there to delete. A
     * repeated deletion moves the instant forward, never back, and piles no
     * rows. Raw SQL so that the comparison is part of the statement that
     * writes (`INSERT ... ON CONFLICT DO UPDATE`).
     *
     * @param model - The mirror the record belonged to.
     * @param scope - The source the identifier belongs to.
     * @param externalId - What the source calls the record.
     * @param deletedAt - The `fired_at` of the deletion.
     * @param eventUuid - The `uuid` of the event that deleted it.
     */
    public async mark(model: string, scope: string, externalId: string, deletedAt: Date, eventUuid: string): Promise<void> {
        await activeClient().$executeRaw(Prisma.sql`
            INSERT INTO "operations"."deleted_record" ("model_name", "campus_uuid", "external_id", "deleted_at", "event_uuid", "expires_at", "created_at", "updated_at")
            VALUES (${model}, ${scope}, ${externalId}, ${deletedAt}::timestamptz, ${eventUuid}, ${new Date(deletedAt.getTime() + this.retentionMs)}::timestamptz, now(), now())
            ON CONFLICT ("model_name", "campus_uuid", "external_id") DO UPDATE
            SET "deleted_at" = EXCLUDED."deleted_at",
                "event_uuid" = EXCLUDED."event_uuid",
                "expires_at" = EXCLUDED."expires_at"
            WHERE "deleted_record"."deleted_at" < EXCLUDED."deleted_at"`);
    }

    /**
     * Whether a write of a record must be discarded: a mark that has not
     * expired says it was deleted at or after the instant of the write.
     *
     * @param model - The mirror.
     * @param scope - The source the identifier belongs to.
     * @param externalId - What the source calls the record.
     * @param firedAt - The `fired_at` of the event that would write it.
     * @returns Whether the write is blocked.
     */
    public async blocks(model: string, scope: string, externalId: string, firedAt: Date): Promise<boolean> {
        const mark = await this.markOf(model, scope, externalId);

        return mark !== null && mark.getTime() >= firedAt.getTime();
    }

    /**
     * Whether a record has a mark that has not expired.
     *
     * @param model - The mirror.
     * @param scope - The source the identifier belongs to.
     * @param externalId - What the source calls the record.
     * @returns Whether it is marked deleted.
     */
    public async marked(model: string, scope: string, externalId: string): Promise<boolean> {
        return await this.markOf(model, scope, externalId) !== null;
    }

    /**
     * Forgets the mark of a record that was created again by a newer event,
     * so that a later deletion is not mistaken for an old one.
     *
     * @param model - The mirror.
     * @param scope - The source the identifier belongs to.
     * @param externalId - What the source calls the record.
     */
    public async forget(model: string, scope: string, externalId: string): Promise<void> {
        await activeClient().deletedRecord.deleteMany({ where: { modelName: model, campusUuid: scope, externalId } });
    }

    /**
     * The instant of the deletion of a record, while its mark has not expired
     * by the clock of the database. Raw SQL because Prisma cannot compare a
     * column with the clock of the database.
     *
     * @param model - The mirror.
     * @param scope - The source the identifier belongs to.
     * @param externalId - What the source calls the record.
     * @returns The instant, or `null` when there is no live mark.
     */
    private async markOf(model: string, scope: string, externalId: string): Promise<Date | null> {
        const [row] = await activeClient().$queryRaw<{ deleted_at: Date }[]>(Prisma.sql`
            SELECT "deleted_at" FROM "operations"."deleted_record"
            WHERE "model_name" = ${model} AND "campus_uuid" = ${scope} AND "external_id" = ${externalId} AND "expires_at" > now()`);

        return row?.deleted_at ?? null;
    }
}
