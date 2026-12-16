import type { CaptioningJobDetails, RemoteCancellationDetails } from "../queue/process-details.types";

/**
 * The details of `REMOTE_CANCELLATION`, which, besides the requests to cancel,
 * carries the read grants to revoke and how many rounds it has tried.
 */
export interface RemoteCleanupDetails extends RemoteCancellationDetails {
    /** The uuids of the read grants of the captioning, revoked through the API of the file manager. */
    grantUuids?: string[];
    /** How many rounds failed so far; each waits longer than the one before. */
    rounds?: number;
}

/**
 * A read grant as a job keeps it: a reference, and its address only until the
 * job is done, sealed for this service when it has an `EVENT_ENCRYPTION_KEY_FILE`.
 */
export interface KeptGrant {
    /** The grant, to revoke it later. */
    uuid?: string;
    /** The rendition it reads. */
    rendition: string;
    /** Its address, sealed when possible; removed once the job is done. */
    url?: string;
}

/** The details of a job that may carry a read grant. */
export interface GrantJobDetails extends Omit<CaptioningJobDetails, "grant"> {
    grant?: KeptGrant;
}
