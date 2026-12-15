import type { SegmentBody } from "../events/event.types";

/** A part of a result as {@link InboundService} keeps it. */
export interface KeptPart {
    readonly language: string | null;
    readonly sha256: string;
    readonly model: string | null;
    readonly segments: SegmentBody[];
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
}
