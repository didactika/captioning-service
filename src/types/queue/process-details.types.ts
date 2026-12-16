import type { ProcessType } from "@prisma/client";

/** What every job keeps, whatever its type. */
export interface ProcessDetailsBase {
    /** Why the last attempt did not finish it. */
    lastReason?: string;

    /** How many times the job waited without spending an attempt. */
    waits?: number;

    /** Why the job was deliberately not done. */
    skippedReason?: string;

    /** When the job started its current run of waits, as an ISO instant; waiting past the ceiling fails it. */
    waitingSince?: string;
}

/** A job about one captioning. */
export interface CaptioningJobDetails extends ProcessDetailsBase {
    /** The captioning. */
    captioningUuid: string;
    /** The failure code the captioning gets if the job runs out of attempts. */
    failureCode?: string;
    /** The read grant the file manager gave by the bus, when it came that way. */
    grant?: { url: string; rendition: string };
}

/** A job about one track of a captioning. */
export interface TrackJobDetails extends CaptioningJobDetails {
    /** The language of the track. */
    language: string;
}

/** The requests a canceled captioning had asked of transcription and translation through their API. */
export interface RemoteCancellationDetails extends CaptioningJobDetails {
    /** The `request.uuid` of its transcription, when it was still running. */
    transcriptionUuid?: string;
    /** The `request.uuid` of its translation, when it was still running. */
    translationUuid?: string;
}

/** One target swept past its retention. */
export interface RetentionCleanupDetails extends ProcessDetailsBase {
    target:
        | "finished_job"
        | "failed_job"
        | "service_call"
        | "audit_entry"
        | "message"
        | "received_message"
        | "metric"
        | "captioning";
}

/** The payload of each job type. */
export interface ProcessDetailsByType {
    [ProcessType.CAPTIONING_START]: CaptioningJobDetails;
    [ProcessType.MEDIA_PROVISION]: CaptioningJobDetails;
    [ProcessType.TRANSCRIPTION_POLL]: CaptioningJobDetails;
    [ProcessType.TRANSCRIPT_READY]: CaptioningJobDetails;
    [ProcessType.TRANSLATION_POLL]: CaptioningJobDetails;
    [ProcessType.TRANSLATION_READY]: TrackJobDetails;
    [ProcessType.TRACK_PUBLICATION]: TrackJobDetails;
    [ProcessType.RETENTION_CLEANUP]: RetentionCleanupDetails;
    [ProcessType.REMOTE_CANCELLATION]: RemoteCancellationDetails;
}

/** The payload of any job. */
export type ProcessDetails = ProcessDetailsByType[ProcessType];
