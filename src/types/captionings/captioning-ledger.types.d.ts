import type { Captioning, CaptioningStatus, TrackKind, TrackStatus } from "@prisma/client";
import type { ReviewEntry } from "./review.types";

/** One step of the history of a captioning. */
export interface HistoryEntry {
    readonly status: string;
    readonly at: string;
    readonly reason?: string;
}

/** What is learnt of the file and its medium while a captioning starts or hands the medium over. */
export interface MediaFacts {
    readonly rendition?: string | null;
    readonly libraryProvider?: string | null;
    readonly libraryExternalId?: string | null;
    readonly fileName?: string | null;
}

/** A track whose text is ready to be stored. */
export interface ReadyText {
    /** The WebVTT content. */
    readonly content: string;
    readonly sha256: string | null;
    readonly model: string | null;
}

/** What `TRANSCRIPT_READY` decided once the text of the speech is known. */
export interface TranscribedOutcome {
    /** The status the captioning was read in: transcribed, still with the transcription service, or waiting when a person wrote the caption. */
    readonly from: CaptioningStatus;
    /** The language of the speech. */
    readonly language: string;
    /** The text of the original language: the transcript, or the caption a person wrote when it is kept instead; kept as long as a retry may need it. */
    readonly original: ReadyText;
    /** The key of the caption a person wrote that the text comes from, when it does. */
    readonly captionKey: string | null;
    /** The target languages other than the language of the speech. */
    readonly targets: readonly string[];
    /** Why, kept in the history. */
    readonly reason?: string;
    /** What the transcription reported for review; when not empty every track of the captioning is held. */
    readonly review: readonly ReviewEntry[];
}

/** How one target language of a translation ended, as `translation_request_completed` tells it. */
export interface EndedTarget {
    readonly language: string;
    readonly status: "done" | "failed";
    readonly reason_code?: string;
}

/** Which languages of a captioning a change of the ledger is about. */
export interface LanguageSelection {
    /** The statuses they may be in. */
    readonly statuses: readonly TrackStatus[];
    /** Only the original, or only the translations. */
    readonly kind?: TrackKind;
    /** Only this language. */
    readonly language?: string;
    /** Every language but these. */
    readonly notIn?: readonly string[];
    /** Only the languages produced by this translation request. */
    readonly translationUuid?: string;
}

/**
 * What a retry of one language of a captioning came to: `retried`, with the
 * captioning after it; `unknown_language` when the captioning has no such
 * language; `not_failed` when the language is not failed; `not_retryable`
 * when it is failed but cannot be retried (its text no longer exists, a
 * review rejected it, or the transcription failed before it had any);
 * `file_busy` when reopening the captioning would give its file two
 * captionings in progress.
 */
export type RetryOutcome =
    | { readonly result: "retried"; readonly captioning: Captioning }
    | { readonly result: "unknown_language" }
    | { readonly result: "not_failed" }
    | { readonly result: "not_retryable"; readonly message: string }
    | { readonly result: "file_busy" };
