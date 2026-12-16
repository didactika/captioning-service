import type { CaptioningStatus } from "@prisma/client";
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
    /** The original track: its text, or `null` when the caption a person wrote is kept instead. */
    readonly original: ReadyText | null;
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
