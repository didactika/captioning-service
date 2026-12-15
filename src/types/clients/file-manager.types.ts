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

/** A file, with its renditions and the references of its attachments. */
export interface ManagedFile {
    readonly uuid: string;
    /** The library that holds it. */
    readonly library: LibraryReference;
    readonly name: string;
    readonly media_type: string;
    readonly status: string;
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

/** What a choice of rendition looks at: from the API of the file manager or from `file_available`. */
export interface RenditionCandidate {
    readonly key: string;
    readonly kind: string;
    readonly has_audio: boolean;
    readonly size_bytes?: number | null;
}
