import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma, TrackStatus } from "@prisma/client";
import { activeClient } from "../../database/transaction-context";
import { ACTIVE_STATUSES } from "./captioning-statuses";
import type { Refusal } from "../../types/captionings/failure.types";

/**
 * The rules a request meets before a captioning starts, in one place: at most
 * `MAX_TARGETS` target languages, at most one captioning of a file in
 * progress, and, with `EXISTING_AUTO_CAPTIONS=keep`, no new captioning of a
 * file whose automatic captions this service already stored unless the
 * request says `force`.
 *
 * The rules are read in the transaction that creates the captioning. The one
 * captioning per file is also guarded by the database, with a partial unique
 * index: two requests that both pass the count meet there, and the second is
 * refused as `captioning_in_progress` ({@link AdmissionPolicy.isFileConflict}).
 */
@Injectable()
export class AdmissionPolicy {
    /** The most target languages a captioning may ask for. */
    public readonly maxTargets: number;

    private readonly keepExisting: boolean;

    public constructor(config: ConfigService) {
        this.maxTargets = config.getOrThrow<number>("MAX_TARGETS");
        this.keepExisting = config.getOrThrow<string>("EXISTING_AUTO_CAPTIONS") === "keep";
    }

    /**
     * The refusal of a file that already has a captioning in progress.
     *
     * @returns The refusal.
     */
    public static inProgress(): Refusal {
        return { code: "captioning_in_progress", message: "The file already has a captioning in progress; cancel it or wait for it to end." };
    }

    /**
     * Whether an error is the database refusing a second captioning in
     * progress of a file, or a second captioning with the same uuid: both are
     * unique violations, told apart by the caller by looking for the uuid.
     *
     * @param error - What was thrown.
     * @returns Whether it is a unique violation.
     */
    public static isUniqueViolation(error: unknown): boolean {
        return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
    }

    /**
     * Why a request may not start, when it may not. Runs in the transaction of the caller.
     *
     * @param fileUuid - The file.
     * @param targets - How many target languages it asks for.
     * @param force - Whether it asks to replace automatic captions kept.
     * @returns The refusal, or `null` when it may start.
     */
    public async refusal(fileUuid: string, targets: number, force: boolean): Promise<Refusal | null> {
        if (targets > this.maxTargets) return { code: "too_many_languages", message: `At most ${this.maxTargets} target languages.` };
        if (await this.inProgress(fileUuid)) return AdmissionPolicy.inProgress();
        if (!force && await this.keeps(fileUuid)) {
            return { code: "auto_captions_exist", message: "The file already has automatic captions and EXISTING_AUTO_CAPTIONS is keep; send force: true to replace them." };
        }

        return null;
    }

    /**
     * Whether a new medium announced by the file manager is left alone: its
     * file has a captioning in progress, or automatic captions kept.
     *
     * @param fileUuid - The file.
     * @returns Whether to leave it alone.
     */
    public async leavesAlone(fileUuid: string): Promise<boolean> {
        return await this.inProgress(fileUuid) || await this.keeps(fileUuid);
    }

    private async inProgress(fileUuid: string): Promise<boolean> {
        return await activeClient().captioning.count({ where: { fileUuid, status: { in: [...ACTIVE_STATUSES] } } }) > 0;
    }

    private async keeps(fileUuid: string): Promise<boolean> {
        if (!this.keepExisting) return false;

        return await activeClient().track.count({ where: { status: TrackStatus.STORED, captioning: { fileUuid } } }) > 0;
    }
}
