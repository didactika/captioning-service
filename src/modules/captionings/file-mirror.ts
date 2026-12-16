import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma } from "@prisma/client";
import { activeClient, runTransaction } from "../../database/transaction-context";
import { DeletedRecordService } from "./deleted-record.service";
import type { FileFact, FileFactOutcome, KnownFile } from "../../types/files/file-mirror.types";

/** The longest reason of a failure kept, the size of `failure_reason`; a longer one is cut, never refused. */
const MAX_FAILURE_REASON = 80;

/** The name of the mirror in the marks of `operations.deleted_record`. */
export const FILE_MIRROR_MODEL = "mirror_file_manager.file";

/**
 * The status of the files of the file manager, mirrored in
 * `mirror_file_manager.file` from its events only (`file_created`,
 * `file_imported`, `file_available`, `file_failed`, `file_expired`,
 * `file_deleted`), as its contract publishes them: only what the captioning
 * reads, to start a captioning only for a file that is available and to end
 * the captionings of a file that failed, expired or was deleted. A row is
 * named by the `file.uuid` of the events, its `external_id`; the file manager
 * names a file by that uuid alone, so the source the identifier belongs to,
 * in the marks of deletions, is the namespace of the file manager.
 *
 * `fired_at` is the only key that orders the events, which may arrive in any
 * order and more than once: an event changes the row only when it is newer
 * than the last event applied, and the comparison travels inside the
 * statement that writes. A deletion removes the row and leaves a mark in
 * `operations.deleted_record` ({@link DeletedRecordService}), so that an older
 * event that arrives after it does not write the file back.
 */
@Injectable()
export class FileMirror {
    private readonly scope: string;

    public constructor(
        config: ConfigService,
        private readonly deleted: DeletedRecordService,
    ) {
        this.scope = config.getOrThrow<string>("FILE_MANAGER_EVENT_NAMESPACE");
    }

    /**
     * Applies what an event says of a file, when it is newer than what the
     * mirror knows and the file was not deleted at or after it. Raw SQL so
     * that the comparison with `fired_at` is part of the statement that
     * writes (`INSERT ... ON CONFLICT DO UPDATE ... WHERE`), which the upsert
     * of Prisma cannot condition; two events of one file can then never both
     * pass a check made before either writes. `xmax = 0` tells a row created
     * from one updated, so that only a creation forgets an old mark.
     *
     * @param fact - What the event says.
     * @returns Whether it was applied, was the last one applied already, or is older than what stands.
     */
    public async apply(fact: FileFact): Promise<FileFactOutcome> {
        return await runTransaction(async () => {
            if (await this.deleted.blocks(FILE_MIRROR_MODEL, this.scope, fact.uuid, fact.firedAt)) return "stale";

            const rows = await activeClient().$queryRaw<{ created: boolean }[]>(Prisma.sql`
                INSERT INTO "mirror_file_manager"."file" ("external_id", "status", "failure_reason", "last_event_fired_at", "last_event_uuid", "created_at", "updated_at")
                VALUES (${fact.uuid}::uuid, ${fact.status}::"mirror_file_manager"."FileStatus", ${fact.failureReason?.slice(0, MAX_FAILURE_REASON) ?? null}, ${fact.firedAt}::timestamptz, ${fact.eventUuid}::uuid, now(), now())
                ON CONFLICT ("external_id") DO UPDATE
                SET "status" = EXCLUDED."status",
                    "failure_reason" = EXCLUDED."failure_reason",
                    "last_event_fired_at" = EXCLUDED."last_event_fired_at",
                    "last_event_uuid" = EXCLUDED."last_event_uuid",
                    "updated_at" = now()
                WHERE "file"."last_event_fired_at" IS NULL
                   OR "file"."last_event_fired_at" < EXCLUDED."last_event_fired_at"
                RETURNING ("xmax" = 0) AS "created"`);
            const [row] = rows;

            if (row) {
                if (row.created) await this.deleted.forget(FILE_MIRROR_MODEL, this.scope, fact.uuid);

                return "applied";
            }

            const current = await activeClient().mirrorFile.findUnique({ where: { externalId: fact.uuid }, select: { lastEventUuid: true } });

            return current?.lastEventUuid === fact.eventUuid ? "current" : "stale";
        });
    }

    /**
     * Applies the deletion of a file: leaves its mark, whether or not the
     * mirror knew it, and removes its row unless an event newer than the
     * deletion stands. Raw SQL so that the comparison with `fired_at` is part
     * of the statement that deletes.
     *
     * @param uuid - The file.
     * @param firedAt - The `fired_at` of `file_deleted`.
     * @param eventUuid - Its `uuid`.
     */
    public async remove(uuid: string, firedAt: Date, eventUuid: string): Promise<void> {
        await runTransaction(async () => {
            await this.deleted.mark(FILE_MIRROR_MODEL, this.scope, uuid, firedAt, eventUuid);
            await activeClient().$executeRaw(Prisma.sql`
                DELETE FROM "mirror_file_manager"."file"
                WHERE "external_id" = ${uuid}::uuid
                  AND ("last_event_fired_at" IS NULL OR "last_event_fired_at" < ${firedAt}::timestamptz)`);
        });
    }

    /**
     * What the mirror knows of a file: its row, or, once it was deleted, that
     * it was, while the mark of its deletion lasts.
     *
     * @param uuid - The file.
     * @returns Its status, or `null` when no event told it.
     */
    public async of(uuid: string): Promise<KnownFile | null> {
        const row = await activeClient().mirrorFile.findUnique({ where: { externalId: uuid }, select: { status: true, failureReason: true } });

        if (row) return { status: row.status, failureReason: row.failureReason };

        return await this.deleted.marked(FILE_MIRROR_MODEL, this.scope, uuid) ? { status: "deleted", failureReason: null } : null;
    }
}
