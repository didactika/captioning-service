import type { FileStatus } from "@prisma/client";
import type { MediaFacts } from "../captionings/captioning-ledger.types";

/** What one event of the file manager says of the status of a file. */
export interface FileFact {
    /** The file. */
    readonly uuid: string;
    /** Where it is now. */
    readonly status: FileStatus;
    /** Why it failed, when it did. */
    readonly failureReason?: string | null;
    /** The `fired_at` of the event. */
    readonly firedAt: Date;
    /** The `uuid` of the event. */
    readonly eventUuid: string;
}

/**
 * What applying a fact did to the mirror: `applied` when it was newer than
 * what the mirror knew; `current` when this very event was the last one
 * applied, as when it is delivered again after its effects were cut short;
 * `stale` when a newer event or read already stands.
 */
export type FileFactOutcome = "applied" | "current" | "stale";

/** The status the mirror knows of a file. */
export interface KnownFile {
    /** Where it is. */
    readonly status: FileStatus;
    /** Why it failed, when it did. */
    readonly failureReason: string | null;
}

/** What the start of a captioning found of its file before sending anything. */
export interface FileCheck {
    /** Where the file is, or `null` when nothing is known of it, which lets the captioning start as before. */
    readonly status: FileStatus | null;
    /** Why it failed, when it did. */
    readonly failureReason: string | null;
    /** What was learnt of the file and its library while reading it through the API of the file manager. */
    readonly facts: MediaFacts;
}
