import type { SegmentBody } from "../events/event.types";

/** A transcription, as its API tells it. */
export interface RemoteTranscription {
    readonly uuid: string;
    readonly status: "queued" | "planning" | "transcribing" | "assembling" | "completed" | "failed" | "canceled";
    readonly language: string | null;
    readonly failure: { reason_code: string; message: string; retryable: boolean } | null;
}

/** The result of a transcription, as its API gives it. */
export interface RemoteTranscript {
    readonly transcript: { language: string | null; segments: SegmentBody[] };
}
