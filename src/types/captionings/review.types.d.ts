/**
 * A stretch of the medium the transcription service left out of the transcript,
 * as `transcript.review` tells it: in milliseconds from the start of the medium.
 */
export interface ReviewRange {
    readonly start_ms: number;
    readonly end_ms: number;
    /** Why: `repetition` when the speech model kept writing the same words there. */
    readonly reason: string;
}

/**
 * A piece the translation service left without translation, as `target.review`
 * tells it: its position in the content sent, which for a captioning is the
 * index of a segment of the transcript.
 */
export interface ReviewItem {
    readonly index: number;
    /** Why: `broken` when every translation of it came out broken. */
    readonly reason: string;
}

/** The stage that reported something to check. */
export type ReviewStage = "transcription" | "translation";

/**
 * One stretch of a captioning to check, as it is kept and shown: the stage that
 * reported it, its language (of the speech for the transcription, the target
 * for a translation) and its times in milliseconds from the start of the medium.
 */
export interface ReviewEntry {
    stage: ReviewStage;
    language: string | null;
    start_ms: number;
    end_ms: number;
    reason: string;
}

/** What a person decided about a captioning that needs a review. */
export type ReviewDecision = "approve" | "retranscribe" | "reject";

/**
 * How the transcription service writes the speech: `verbatim`, every word as it
 * was said (its default), or `clean`, without fillers and repetitions. A review
 * may ask for it when it sends a captioning back to the transcription.
 */
export type TranscriptMode = "verbatim" | "clean";

/** What a review may ask for when it sends a captioning back to the transcription. */
export interface RetranscribeOptions {
    /** The mode of the new transcription and of every later one; left out, the captioning keeps the one it had. */
    readonly transcriptMode?: TranscriptMode;
    /** The longest region, in seconds, the new transcription and every later one cut the medium in; left out, the captioning keeps the one it had. */
    readonly regionMaxSeconds?: number;
}
