import type { SegmentBody } from "../events/event.types";
import type { ReviewItem, ReviewRange } from "./review.types";

/** A part of a result, as transcription or translation tell it. */
export interface ReceivedPart {
    readonly index: number;
    readonly count: number;
    readonly language: string | null;
    readonly sha256: string;
    readonly segments: readonly SegmentBody[];
    readonly model: string | null;
    /** What the transcription left out of the transcript, for review; every part repeats it. Absent in a message that does not tell it. */
    readonly reviewRanges?: readonly ReviewRange[];
    /** The pieces the translation left without translation, for review; every part repeats it. Absent in a message that does not tell it. */
    readonly reviewItems?: readonly ReviewItem[];
}

/** Why the other service could not do its part. */
export interface ReceivedFailure {
    readonly reason_code: string;
    readonly message: string;
    readonly retryable: boolean;
    /** Who has to act, when the other service tells it: `requester` when it rejected what this service sent, `service` when it could not finish. */
    readonly side?: "requester" | "service";
}
