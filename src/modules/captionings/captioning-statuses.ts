import { CaptioningStatus, TrackStatus } from "@prisma/client";

/** While the transcription service has the captioning: asked for, then started. */
export const TRANSCRIPTION_STATUSES: readonly CaptioningStatus[] = [CaptioningStatus.TRANSCRIPTION_REQUESTED, CaptioningStatus.TRANSCRIBING];

/** While the translation service has the captioning: asked for, then started. */
export const TRANSLATION_STATUSES: readonly CaptioningStatus[] = [CaptioningStatus.TRANSLATION_REQUESTED, CaptioningStatus.TRANSLATING];

/** Once the transcription was asked for and until the captioning ends: its tracks may be published. */
export const WORKING_STATUSES: readonly CaptioningStatus[] = [...TRANSCRIPTION_STATUSES, CaptioningStatus.TRANSCRIBED, ...TRANSLATION_STATUSES, CaptioningStatus.PUBLISHING];

/** Every status of a captioning that has not ended. */
export const ACTIVE_STATUSES: readonly CaptioningStatus[] = [CaptioningStatus.WAITING, ...WORKING_STATUSES];

/** The statuses a captioning ends in. */
export const FINAL_STATUSES: readonly CaptioningStatus[] = [CaptioningStatus.COMPLETED, CaptioningStatus.COMPLETED_WITH_FAILURES, CaptioningStatus.FAILED, CaptioningStatus.CANCELED];

/** The statuses of a track that has not ended. */
export const OPEN_TRACK_STATUSES: readonly TrackStatus[] = [TrackStatus.PENDING, TrackStatus.READY, TrackStatus.STORING];

/** The statuses a track ends in. */
export const FINAL_TRACK_STATUSES: readonly TrackStatus[] = [TrackStatus.STORED, TrackStatus.KEPT, TrackStatus.FAILED, TrackStatus.CANCELED];
