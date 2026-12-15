/** What a message says of a captioning; nothing else of it travels. */
export interface CaptioningReferenceBody {
    /** The `uuid` of the captioning: the `request.uuid` of whoever asked, or one of the service. */
    uuid: string;
    /** The `request.reference` of whoever asked, when there was one. */
    reference?: string;
}

/** The file a captioning is about. */
export interface FileReferenceBody {
    uuid: string;
}

/** Why a captioning could not be completed. */
export interface FailureBody {
    reason_code: string;
    message: string;
    retryable: boolean;
}

/** How one track of a captioning ended. */
export interface TrackOutcomeBody {
    language: string;
    kind: "original" | "translated";
    status: "stored" | "kept" | "failed";
    key?: string;
    reason_code?: string;
}

/** A segment, as transcription and translation exchange them. */
export interface SegmentBody {
    start_ms: number;
    end_ms: number;
    text: string;
    language?: string;
}

/** Every message the service writes to its outbox: its own events, and the orders it sends to other services. */
export type ServiceEvent =
    | { name: "captioning_started"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody; targets: string[] } }
    | { name: "caption_published"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody; track: { language: string; kind: "original" | "translated"; key: string; status: "stored" | "kept" } } }
    | { name: "captioning_completed"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody; language: string | null; tracks: TrackOutcomeBody[] } }
    | { name: "captioning_failed"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody; failure: FailureBody } }
    | { name: "captioning_canceled"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody } }
    | { name: "notification_generated"; body: { notification: { kind: string; severity: "warning" | "error"; details_version: number; details: Record<string, unknown> } } }
    | { name: "transcribe_media"; namespace: string; body: { request: { uuid: string; reference?: string; priority: string }; media: { url?: string; content_type?: string }; options: { languages: string[] } } }
    | { name: "provide_media"; namespace: string; body: { request: { uuid: string }; media: { url: string } } }
    | { name: "cancel_transcription"; namespace: string; body: { request: { uuid: string } } }
    | { name: "translate_content"; namespace: string; body: { request: { uuid: string; reference?: string; priority: string }; source_language: string; target_languages: string[]; content: { type: "segments"; items: SegmentBody[] } } }
    | { name: "cancel_translation"; namespace: string; body: { request: { uuid: string } } }
    | { name: "issue_read_grant"; namespace: string; body: { request: { uuid: string; reference: string }; requester: string; file: { uuid: string }; rendition: string; expires_in_seconds: number } }
    | { name: "read_attachment"; namespace: string; body: { request: { uuid: string; reference: string }; requester: string; file: { uuid: string }; attachment: { kind: string; language: string; origin: "manual" } } }
    | { name: "store_attachment"; namespace: string; body: { request: { uuid: string; reference: string }; requester: string; file: { uuid: string }; attachment: { kind: string; key: string; label: string; language: string; origin: "generated"; media_type: string; content: string }; replace: "generated_only" } };
