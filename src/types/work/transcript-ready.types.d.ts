import type { ReviewEntry, ReviewItem, ReviewRange } from "../captionings/review.types";
import type { SegmentBody } from "../events/event.types";

/** A part of a result as {@link InboundService} keeps it. */
export interface KeptPart {
    readonly language: string | null;
    readonly sha256: string;
    readonly model: string | null;
    readonly segments: SegmentBody[];
    /** What the transcription left out, for review; absent in a part kept before reviews existed. */
    readonly reviewRanges?: ReviewRange[];
    /** The pieces the translation left without translation, for review; absent in a part kept before reviews existed. */
    readonly reviewItems?: ReviewItem[];
}

/** The text of the speech of a file that the other languages are translated from. */
export interface SpeechText {
    /** The language of the speech. */
    readonly language: string;
    readonly segments: SegmentBody[];
    /** The key of the caption a person wrote that the text comes from, or `null` when it comes from the transcription. */
    readonly captionKey: string | null;
    readonly sha256: string | null;
    readonly model: string | null;
    /** What the transcription reported for review; empty when the text comes from a caption a person wrote. */
    readonly review: readonly ReviewEntry[];
}

/** A fingerprint of segments fed a few at a time. */
export interface FingerprintStream {
    /** Adds the next segments, in order. */
    add(segments: readonly SegmentBody[]): void;
    /** The fingerprint of every segment added, once they are all there. */
    digest(): string;
}

/** The segments of a result whose parts were joined, with what its first part told. */
export interface JoinedResult {
    readonly segments: SegmentBody[];
    readonly first: KeptPart;
}
