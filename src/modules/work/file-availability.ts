import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Captioning } from "@prisma/client";
import DatabaseClock from "../../database/database-clock";
import { FileMirror } from "../captionings/file-mirror";
import { FileManagerClient } from "../clients/file-manager.client";
import type { FileCheck } from "../../types/files/file-mirror.types";

/** How long the start of a captioning waits before it looks again at a file that is not available yet. */
export const FILE_WAIT_MS = 30_000;

/**
 * Tells the start of a captioning where its file is, before anything is sent
 * for it. By the bus (`FILE_MANAGER_TRANSPORT=bus`) it reads the mirror the
 * events of the file manager keep, so it calls nobody; a file the mirror does
 * not know (one that existed before the mirror, or whose events were lost)
 * may start, as before, and the file manager answers for it when it is read.
 * Through the API it reads the file, and writes what it found to the mirror
 * under the rule of `fired_at`.
 */
@Injectable()
export class FileAvailability {
    private readonly byBus: boolean;

    public constructor(
        config: ConfigService,
        private readonly mirror: FileMirror,
        private readonly files: FileManagerClient,
    ) {
        this.byBus = config.getOrThrow<string>("FILE_MANAGER_TRANSPORT") === "bus";
    }

    /**
     * Where the file of a captioning is.
     *
     * @param captioning - The captioning.
     * @returns The status, `null` when it is not known, and what the read learnt of the file.
     * @throws ServiceError when the API of the file manager fails.
     */
    public async check(captioning: Pick<Captioning, "fileUuid">): Promise<FileCheck> {
        if (this.byBus) {
            const known = await this.mirror.of(captioning.fileUuid);

            return { status: known?.status ?? null, failureReason: known?.failureReason ?? null, facts: {} };
        }

        const readAt = await DatabaseClock.now();
        const file = await this.files.file(captioning.fileUuid);
        const failureReason = file.status === "failed" ? file.failure_reason ?? null : null;

        await this.mirror.read(captioning.fileUuid, file.status, failureReason, readAt);

        return { status: file.status, failureReason, facts: { libraryProvider: file.library.provider, libraryExternalId: file.library.external_id, fileName: file.name } };
    }
}
