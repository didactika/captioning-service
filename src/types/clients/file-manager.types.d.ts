/** A rendition of a file, as the file manager tells it. */
export interface Rendition {
    readonly key: string;
    readonly kind: "original" | "video" | "audio";
    readonly has_audio: boolean;
    readonly has_video: boolean;
    readonly size_bytes: number | null;
}

/** A library, as the file manager names it: by its provider and by what identifies it there. */
export interface LibraryReference {
    readonly provider: string;
    readonly external_id: string;
}

/**
 * Where a file is in its life, as the file manager tells it: `pending_upload`
 * waits for its content until `expires_at`, `processing` has it and its
 * provider prepares it, `available` can be read, `failed` was refused or
 * given up by the provider, `expired` never got its content in time.
 */
export type ManagedFileStatus = "pending_upload" | "processing" | "available" | "failed" | "expired";

/** A file, with its renditions and the references of its attachments. */
export interface ManagedFile {
    readonly uuid: string;
    /** The library that holds it. */
    readonly library: LibraryReference;
    readonly name: string;
    readonly media_type: string;
    readonly status: ManagedFileStatus;
    /** Only while `failed`: why. */
    readonly failure_reason?: string | null;
    readonly renditions?: Rendition[];
}

/** The record of an attachment, and the fingerprint to send back to change it. */
export interface AttachmentRecord {
    readonly origin: "generated" | "manual";
    readonly etag: string | null;
}

/** What is written as an attachment. */
export interface AttachmentWrite {
    readonly label: string;
    readonly language: string;
    readonly origin: "generated";
    readonly media_type: string;
    readonly content: string;
}

/** A read grant as the file manager answers it: its uuid, its address and the rendition it reads. */
export interface IssuedGrant {
    readonly uuid?: string;
    readonly url: string;
    readonly rendition: string;
}
