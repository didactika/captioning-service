import type { SegmentBody } from "../events/event.types";

/** A translation, as its API tells it. */
export interface RemoteTranslation {
    readonly uuid: string;
    readonly status: "queued" | "planning" | "translating" | "completed" | "failed" | "canceled";
    readonly targets: { language: string; status: string; routes: { model: string }[]; failure: { reason_code: string; message: string } | null }[];
    readonly failure: { reason_code: string; message: string } | null;
}

/** The result of one target language, as its API gives it. */
export interface RemoteTargetResult {
    readonly target: { language: string; routes: { model: string }[]; content: { type: "segments"; items: SegmentBody[] } };
}
