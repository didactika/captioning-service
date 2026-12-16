import type { ReviewItem } from "../captionings/review.types";
import type { SegmentBody } from "../events/event.types";

/** A translation, as its API tells it. */
export interface RemoteTranslation {
    readonly uuid: string;
    readonly status: "queued" | "planning" | "translating" | "completed" | "partially_completed" | "failed" | "canceled";
    readonly targets: { language: string; status: string; routes: { model: string }[]; failure: { reason_code: string; message: string } | null }[];
    /** With `failed`: why no language could be translated. */
    readonly failure: { reason_code: string; message: string; retryable?: boolean } | null;
    /** When the translation service took it. */
    readonly created_at?: string;
}

/** The result of one target language, as its API gives it. */
export interface RemoteTargetResult {
    readonly target: { language: string; routes: { model: string }[]; sha256?: string; content: { type: "segments"; items: SegmentBody[] }; review?: ReviewItem[] };
}
