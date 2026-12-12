import type { SegmentBody } from "../events/event.types";

/** A part of a result, as transcription or translation tell it. */
export interface ReceivedPart {
    readonly index: number;
    readonly count: number;
    readonly language: string | null;
    readonly sha256: string;
    readonly segments: readonly SegmentBody[];
    readonly model: string | null;
}

/** Why the other service could not do its part. */
export interface ReceivedFailure {
    readonly reason_code: string;
    readonly message: string;
    readonly retryable: boolean;
}
