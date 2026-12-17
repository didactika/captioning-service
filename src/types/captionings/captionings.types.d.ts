import type { Captioning, CaptioningSource } from "@prisma/client";
import type { z } from "zod";
import type { CaptionFileOrderSchema, CaptioningBodySchema, CaptioningListQuerySchema, FileAvailableSchema, FileExpiredSchema, FileFailedSchema, TranscriptionCompletedSchema, TranslationCompletedSchema } from "../../modules/captionings/captioning.schemas";
import type { LibraryReference } from "../clients/file-manager.types";
import type { FailureBody, TrackFailureBody } from "../events/event.types";
import type { HistoryEntry } from "./captioning-ledger.types";
import type { ReviewEntry, TranscriptMode } from "./review.types";
import type { WaitingOn } from "./waiting.types";

/** What {@link CaptioningBodySchema} accepts, once validated. */
export type CaptioningBody = z.infer<typeof CaptioningBodySchema>;

/** What {@link CaptionFileOrderSchema} accepts, once validated. */
export type CaptionFileOrder = z.infer<typeof CaptionFileOrderSchema>;

/** What {@link FileAvailableSchema} accepts, once validated. */
export type FileAvailable = z.infer<typeof FileAvailableSchema>;

/** An event of the file manager that tells where a file is: `file_created` (no status: its content has not arrived), `file_imported` or `file_deleted`. */
export interface FileNoted {
    readonly uuid: string;
    readonly fired_at: string;
    readonly file: { readonly uuid: string; readonly status?: "pending_upload" | "processing" | "available" | "failed" };
}

/** What {@link FileFailedSchema} or {@link FileExpiredSchema} accepts, once validated. */
export type FileEnded = z.infer<typeof FileFailedSchema> | (z.infer<typeof FileExpiredSchema> & { failure?: undefined });

/** What {@link TranscriptionCompletedSchema} accepts, once validated. */
export type TranscriptionCompleted = z.infer<typeof TranscriptionCompletedSchema>;

/** What {@link TranslationCompletedSchema} accepts, once validated. */
export type TranslationCompleted = z.infer<typeof TranslationCompletedSchema>;

/** What {@link CaptioningListQuerySchema} accepts, once validated. */
export type CaptioningListQuery = z.infer<typeof CaptioningListQuerySchema>;

/** A language of a captioning, as the API shows it: a record with a life of its own. */
export interface LanguageView {
    /** Derived from the captioning and the language: the same on every retry. */
    uuid: string;
    language: string;
    kind: string;
    status: string;
    key: string | null;
    model: string | null;
    sha256: string | null;
    /** Why it failed, and whether by itself (`cause: track`) or with its captioning (`cause: captioning`). */
    failure: TrackFailureBody | null;
    /** How many times it was worked on: 1, and one more for every retry. */
    attempts: number;
    /** The `request.uuid` of the translation that produced it; null for the original. */
    translation: { uuid: string | null };
    /** Whether its text is kept and may be read at `/languages/{language}/content`. */
    content_kept: boolean;
    history: HistoryEntry[];
    stored_at: string | null;
}

/** A captioning as the API shows it. */
export interface CaptioningView {
    uuid: string;
    reference: string | null;
    priority: string;
    source: string;
    status: string;
    file: { uuid: string; library: LibraryReference | null; name: string | null };
    source_language: string | null;
    language: string | null;
    target_languages: string[];
    /** The `request.uuid` sent to the transcription service, when its whole result arrived, and the options a review asked for: the transcript mode and the longest region in seconds (null: the default of the service). */
    transcription: { uuid: string | null; finished_at: string | null; mode: TranscriptMode | null; region_max_seconds: number | null };
    translation: { uuid: string | null };
    /** Every language of the captioning: the original first, then the translations, each by its code. */
    languages: LanguageView[];
    /** What the transcription and the translations reported for someone to check; empty when nothing was. */
    review: ReviewEntry[];
    failure: FailureBody | null;
    /** What it waits for besides its status. */
    waiting_on: WaitingOn;
    /** When it is given up on unless something moves it first; null once it ended. */
    deadline_at: string | null;
    /** When it last moved or heard of progress. */
    last_progress_at: string | null;
    history: HistoryEntry[];
    created_at: string;
    started_at: string | null;
    finished_at: string | null;
}

/** Who asks: a caller of the API, the bus, or the file manager through its events. */
export interface Requester {
    readonly subject: string;
    readonly source: CaptioningSource;
    readonly seesAll: boolean;
}

/** A captioning after it was asked for. */
export interface Submission {
    readonly captioning: Captioning;
    /** False when the `request.uuid` already existed and nothing new was created. */
    readonly created: boolean;
}

/** A captioning about to be created, with its file and the languages to caption. */
export interface NewCaptioning {
    readonly uuid: string;
    readonly reference?: string;
    readonly priority: "high" | "normal" | "low";
    readonly fileUuid: string;
    readonly sourceLanguage?: string;
    readonly targets: readonly string[];
    readonly library?: LibraryReference;
    readonly fileName?: string;
    readonly rendition?: string;
}
