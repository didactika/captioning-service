import type { SegmentBody } from "../events/event.types";

/**
 * What is known of the caption a person wrote in the language of the speech
 * of a file: its key and its text as segments, or that there is none to
 * translate from and why.
 */
export type ManualCaptionAnswer =
    | { readonly found: true; readonly key: string; readonly language: string; readonly segments: SegmentBody[] }
    | { readonly found: false; readonly reason: string };

/** A caption as the file manager lists it, with only what is read to choose one. */
export interface ListedCaption {
    readonly kind: string;
    readonly key: string;
    readonly language?: string | null | undefined;
    readonly origin: string;
}

/** The content of a caption read from the file manager. */
export interface CaptionContent {
    readonly key: string;
    readonly language: string;
    readonly content: string;
}
