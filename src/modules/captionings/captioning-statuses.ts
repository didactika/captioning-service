import { CaptioningStatus, TrackStatus } from "@prisma/client";

/** While the transcription service has the captioning: asked for, then started. */
export const TRANSCRIPTION_STATUSES: readonly CaptioningStatus[] = [CaptioningStatus.TRANSCRIPTION_REQUESTED, CaptioningStatus.TRANSCRIBING];

/** While the translation service has the captioning: asked for, then started. */
export const TRANSLATION_STATUSES: readonly CaptioningStatus[] = [CaptioningStatus.TRANSLATION_REQUESTED, CaptioningStatus.TRANSLATING];

/** Once the transcription was asked for and until the captioning ends: its tracks may be published. */
export const WORKING_STATUSES: readonly CaptioningStatus[] = [...TRANSCRIPTION_STATUSES, CaptioningStatus.TRANSCRIBED, ...TRANSLATION_STATUSES, CaptioningStatus.PUBLISHING];

/**
 * The statuses of a captioning that something of this service or of another
 * one moves on, each with a deadline: every status that has not ended except
 * `needs_review`, which waits for a person for as long as it takes.
 */
export const TIMED_STATUSES: readonly CaptioningStatus[] = [CaptioningStatus.WAITING, ...WORKING_STATUSES];

/** Every status of a captioning that has not ended. */
export const ACTIVE_STATUSES: readonly CaptioningStatus[] = [...TIMED_STATUSES, CaptioningStatus.NEEDS_REVIEW];

/**
 * The statuses a captioning ends in. `completed_with_failures` is no longer
 * written: a captioning with at least one language stored or kept completes,
 * and each language keeps its own outcome.
 */
export const FINAL_STATUSES: readonly CaptioningStatus[] = [CaptioningStatus.COMPLETED, CaptioningStatus.FAILED, CaptioningStatus.CANCELED];

/** The statuses of a track on its way to be stored: it has not ended and is not held for a review. */
export const OPEN_TRACK_STATUSES: readonly TrackStatus[] = [TrackStatus.PENDING, TrackStatus.READY, TrackStatus.STORING];

/** The statuses of a track that has not ended: on its way, or held for a review. */
export const UNENDED_TRACK_STATUSES: readonly TrackStatus[] = [...OPEN_TRACK_STATUSES, TrackStatus.HELD];

/** The statuses a track ends in. */
export const FINAL_TRACK_STATUSES: readonly TrackStatus[] = [TrackStatus.STORED, TrackStatus.KEPT, TrackStatus.FAILED, TrackStatus.CANCELED];

/** The statuses of a language whose text the service keeps and shows: on its way to be stored, or held for a review. */
export const TEXT_TRACK_STATUSES: readonly TrackStatus[] = [TrackStatus.READY, TrackStatus.STORING, TrackStatus.HELD];
