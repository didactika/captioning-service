import type { ReviewRange } from "../captionings/review.types";
import type { SegmentBody } from "../events/event.types";

/** A transcription, as its API tells it. */
export interface RemoteTranscription {
    readonly uuid: string;
    readonly status: "queued" | "awaiting_media" | "preparing" | "prepared" | "transcribing" | "assembling" | "completed" | "rejected" | "failed" | "canceled";
    readonly language: string | null;
    /** Why it was rejected or failed, and who has to act: `requester` for a rejected request, `service` for a failed one. */
    readonly failure: { reason_code: string; message: string; retryable: boolean; side?: "requester" | "service" } | null;
    /** When the transcription service took it. */
    readonly created_at?: string;
}

/** The result of a transcription, as its API gives it. */
export interface RemoteTranscript {
    readonly transcript: { language: string | null; sha256?: string; segments: SegmentBody[]; review?: ReviewRange[] };
}
