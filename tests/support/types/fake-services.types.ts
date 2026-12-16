import type http from "node:http";

/** A file the stand-in file manager knows. */
export interface FakeFile {
    readonly uuid: string;
    readonly media_type: string;
    readonly renditions: { key: string; kind: string; has_audio: boolean; has_video: boolean; size_bytes: number | null }[];
    /** Where the file is in its life; `available` when left out, `deleted` for one deleted. */
    status?: "pending_upload" | "processing" | "available" | "failed" | "expired" | "deleted";
    /** Why it failed, while `failed`. */
    failure_reason?: "provider_processing_failed" | "upload_rejected";
}

/** An attachment the stand-in file manager keeps. */
export interface FakeAttachment {
    origin: "generated" | "manual";
    content: string;
    label: string;
    etag: string;
    /** The language of the caption, when the test tells it. */
    language?: string;
}

/** One call received, with the service it went to. */
export interface FakeCall {
    readonly service: "fm" | "tr" | "tl";
    readonly method: string;
    readonly path: string;
    readonly headers: http.IncomingHttpHeaders;
    readonly body: Record<string, unknown> | null;
}

/** A segment, as the stand-in services write them. */
export interface FakeSegment {
    start_ms: number;
    end_ms: number;
    text: string;
    language?: string;
}
