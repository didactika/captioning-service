/**
 * The stage of a captioning a failure comes from: the first part of every
 * `reason_code`, which is always `<stage>_<cause>`.
 *
 * - `request`: the request could not be taken (too many languages, a captioning in progress, captions kept).
 * - `file_manager`: reading the file or the caption a person wrote.
 * - `transcription`: the transcription service, or the transcript it gave.
 * - `translation`: the translation service, or what it gave.
 * - `publication`: storing the tracks in the file manager.
 * - `review`: a person who reviewed what the transcription or a translation reported.
 * - `captioning`: this service itself.
 */
export type FailureStage = "request" | "file_manager" | "transcription" | "translation" | "publication" | "review" | "captioning";

/** Why a track failed: it failed by itself, or the whole captioning failed or was canceled with it open. */
export type TrackFailureCause = "track" | "captioning";

/** Why a request was refused before it started, in the words of the API. */
export type RefusalCode = "too_many_languages" | "captioning_in_progress" | "auto_captions_exist";

/** A request that may not start, and why. */
export interface Refusal {
    /** The code the API answers with; the failure of an order is `request_<code>`. */
    readonly code: RefusalCode;
    /** What happened, in words. */
    readonly message: string;
}
