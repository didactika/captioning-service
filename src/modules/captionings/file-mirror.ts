import { Injectable } from "@nestjs/common";
import { Prisma, type FileStatus } from "@prisma/client";
import { activeClient } from "../../database/transaction-context";
import type { FileFact, FileFactOutcome, KnownFile } from "../../types/files/file-mirror.types";

/** The longest reason of a failure kept, the size of `failure_reason`; a longer one is cut, never refused. */
const MAX_FAILURE_REASON = 80;

/**
 * The status of the files of the file manager, mirrored in
 * `mirror_file_manager.file` from its events (`file_created`,
 * `file_imported`, `file_available`, `file_failed`, `file_expired`,
 * `file_deleted`) and from the reads of its API: only what the captioning
 * reads, to start a captioning only for a file that is available and to end
 * the captionings of a file that failed, expired or was deleted.
 *
 * `fired_at` orders the events, which may arrive in any order and more than
 * once: an event changes the row only when it is newer than the last event
 * applied and than the last read, and the comparison travels inside the
 * statement that writes. A read stamps the instant it started, by the clock of
 * the database, and is written under the same rule. A row is never removed,
 * so that it outlives the file as the mark of its deletion.
 */
@Injectable()
export class FileMirror {
    /**
     * Applies what an event says of a file, when it is newer than what the
     * mirror knows. Raw SQL so that the comparison with `fired_at` is part of
     * the statement that writes (`INSERT ... ON CONFLICT DO UPDATE ... WHERE`),
     * which the upsert of Prisma cannot condition; two events of one file can
     * then never both pass a check made before either writes.
     *
     * @param fact - What the event says.
     * @returns Whether it was applied, was the last one applied already, or is older than what stands.
     */
    public async apply(fact: FileFact): Promise<FileFactOutcome> {
        const rows = await activeClient().$queryRaw<{ uuid: string }[]>(Prisma.sql`
            INSERT INTO "mirror_file_manager"."file" ("uuid", "status", "failure_reason", "last_event_fired_at", "last_event_uuid", "created_at", "updated_at")
            VALUES (${fact.uuid}::uuid, ${fact.status}::"mirror_file_manager"."FileStatus", ${fact.failureReason?.slice(0, MAX_FAILURE_REASON) ?? null}, ${fact.firedAt}::timestamptz, ${fact.eventUuid}::uuid, now(), now())
            ON CONFLICT ("uuid") DO UPDATE
            SET "status" = EXCLUDED."status",
                "failure_reason" = EXCLUDED."failure_reason",
                "last_event_fired_at" = EXCLUDED."last_event_fired_at",
                "last_event_uuid" = EXCLUDED."last_event_uuid",
                "updated_at" = now()
            WHERE GREATEST("file"."last_event_fired_at", "file"."last_synced_at") IS NULL
               OR GREATEST("file"."last_event_fired_at", "file"."last_synced_at") < EXCLUDED."last_event_fired_at"
            RETURNING "uuid"::text AS "uuid"`);

        if (rows.length > 0) return "applied";

        const current = await activeClient().mirrorFile.findUnique({ where: { uuid: fact.uuid }, select: { lastEventUuid: true } });

        return current?.lastEventUuid === fact.eventUuid ? "current" : "stale";
    }

    /**
     * Writes what a read of the API of the file manager found, unless an
     * event fired after the read started already stands. Raw SQL for the same
     * reason as {@link FileMirror.apply}.
     *
     * @param uuid - The file.
     * @param status - Where the read found it.
     * @param failureReason - Why it failed, when it did.
     * @param readAt - When the read started, by the clock of the database.
     */
    public async read(uuid: string, status: FileStatus, failureReason: string | null, readAt: Date): Promise<void> {
        await activeClient().$executeRaw(Prisma.sql`
            INSERT INTO "mirror_file_manager"."file" ("uuid", "status", "failure_reason", "last_synced_at", "created_at", "updated_at")
            VALUES (${uuid}::uuid, ${status}::"mirror_file_manager"."FileStatus", ${failureReason?.slice(0, MAX_FAILURE_REASON) ?? null}, ${readAt}::timestamptz, now(), now())
            ON CONFLICT ("uuid") DO UPDATE
            SET "status" = EXCLUDED."status",
                "failure_reason" = EXCLUDED."failure_reason",
                "last_synced_at" = EXCLUDED."last_synced_at",
                "updated_at" = now()
            WHERE GREATEST("file"."last_event_fired_at", "file"."last_synced_at") IS NULL
               OR GREATEST("file"."last_event_fired_at", "file"."last_synced_at") < EXCLUDED."last_synced_at"`);
    }

    /**
     * What the mirror knows of a file.
     *
     * @param uuid - The file.
     * @returns Its status, or `null` when no event or read told it.
     */
    public async of(uuid: string): Promise<KnownFile | null> {
        const row = await activeClient().mirrorFile.findUnique({ where: { uuid }, select: { status: true, failureReason: true } });

        return row ? { status: row.status, failureReason: row.failureReason } : null;
    }
}
