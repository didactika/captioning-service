import type { FailureStage, TrackFailureCause } from "../captionings/failure.types";
import type { ReviewEntry, TranscriptMode } from "../captionings/review.types";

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

/** Why a captioning, or one of its tracks, could not be completed. */
export interface FailureBody {
    /** The stage it failed in. */
    stage: FailureStage;
    /** Stable code, always `<stage>_<cause>`. */
    reason_code: string;
    /** What happened, in words. */
    message: string;
    /** Whether asking again for the captioning of the file, with a new `request.uuid`, may succeed. */
    retryable: boolean;
}

/** Why a track failed: its failure, and whether it failed by itself or with its captioning. */
export interface TrackFailureBody extends FailureBody {
    /** `track` when the track failed by itself, `captioning` when the captioning failed or was canceled with the track open. */
    cause: TrackFailureCause;
}

/** What a message says of one language of a captioning. */
export interface LanguageReferenceBody {
    /** The `uuid` of the language, derived from the captioning and the language. */
    uuid: string;
    language: string;
    kind: "original" | "translated";
}

/** How one language of a captioning ended. */
export interface LanguageOutcomeBody extends LanguageReferenceBody {
    status: "stored" | "kept" | "failed" | "canceled";
    /** The key of the attachment, when it was stored or kept. */
    key?: string;
    /** Why it failed or was canceled. */
    reason_code?: string;
}

/** A segment, as transcription and translation exchange them. */
export interface SegmentBody {
    start_ms: number;
    end_ms: number;
    text: string;
    language?: string;
}

/** An alert for the operators, published as `notification_generated`. */
export interface NotificationBody {
    /** `captioning_job_failed`, `remote_cancel_undelivered` or `service_access_denied`. */
    kind: "captioning_job_failed" | "remote_cancel_undelivered" | "service_access_denied";
    severity: "warning" | "error";
    details_version: number;
    details: Record<string, unknown>;
}

/** Every message the service writes to its outbox: its own events, and the orders it sends to other services. */
export type ServiceEvent =
    | { name: "captioning_started"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody; targets: string[] } }
    | { name: "caption_published"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody; track: LanguageReferenceBody & { key: string; status: "stored" | "kept" }; after_end?: boolean } }
    | { name: "caption_failed"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody; track: LanguageReferenceBody & { status: "failed" }; failure: TrackFailureBody } }
    | { name: "caption_canceled"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody; track: LanguageReferenceBody & { status: "canceled" } } }
    | { name: "captioning_completed"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody; status: "completed"; language: string | null; languages: LanguageOutcomeBody[] } }
    | { name: "captioning_failed"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody; failure: FailureBody } }
    | { name: "captioning_canceled"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody } }
    | { name: "captioning_review_required"; body: { captioning: CaptioningReferenceBody; file: FileReferenceBody; language: string | null; review: ReviewEntry[] } }
    | { name: "notification_generated"; body: { notification: NotificationBody } }
    | { name: "transcribe_media"; namespace: string; body: { request: { uuid: string; reference?: string; priority: string }; media: { url?: string; content_type?: string }; options: { languages: string[]; transcript_mode?: TranscriptMode; region_max_seconds?: number } } }
    | { name: "provide_media"; namespace: string; body: { request: { uuid: string }; media: { url: string } } }
    | { name: "cancel_transcription"; namespace: string; body: { request: { uuid: string } } }
    | { name: "translate_content"; namespace: string; body: { request: { uuid: string; reference?: string; priority: string }; source_language: string; target_languages: string[]; content: { type: "segments"; items: SegmentBody[] } } }
    | { name: "cancel_translation"; namespace: string; body: { request: { uuid: string } } }
    | { name: "issue_read_grant"; namespace: string; body: { request: { uuid: string; reference: string }; requester: string; file: { uuid: string }; rendition: string; expires_in_seconds: number } }
    | { name: "read_attachment"; namespace: string; body: { request: { uuid: string; reference: string }; requester: string; file: { uuid: string }; attachment: { kind: string; language: string; origin: "manual" } } }
    | { name: "store_attachment"; namespace: string; body: { request: { uuid: string; reference: string }; requester: string; file: { uuid: string }; attachment: { kind: string; key: string; label: string; language: string; origin: "generated"; media_type: string; content: string }; replace: "generated_only" } }
    | { name: "revoke_read_grant"; namespace: string; body: RevokeReadGrantBody };

/**
 * The body of the order `revoke_read_grant`: the captioning it comes from in
 * `request.reference`, the requester, and its grant in `grant` or its
 * grants in `grants`, never both.
 */
export type RevokeReadGrantBody = { request: { uuid: string; reference: string }; requester: string } & ({ grant: { uuid: string }; grants?: never } | { grants: { uuid: string }[]; grant?: never });
