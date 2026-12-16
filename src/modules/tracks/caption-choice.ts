import type { ListedCaption } from "../../types/captionings/manual-caption.types";

/**
 * Chooses, among the captions of a file, the one a person wrote in a
 * language: first the one in exactly that language, otherwise the first in a
 * regional variant of it or of which it is a variant (`es-mx` for `es`), by
 * key in both cases. It is the rule the contract of the file manager gives
 * for `read_attachment` by language, applied here to the list of its API
 * (`GET /v1/files/{uuid}/attachments`) when it is reached through it.
 */
export default class CaptionChoice {
    /**
     * The caption a person wrote in a language.
     *
     * @param captions - The captions of the file.
     * @param language - The language.
     * @returns The caption, or `null`.
     */
    public static manualIn<T extends ListedCaption>(captions: readonly T[], language: string): T | null {
        const asked = language.toLowerCase();
        const manual = captions
            .filter((one) => one.kind === "caption" && one.origin === "manual" && typeof one.language === "string" && one.language.length > 0)
            .sort((one, other) => (one.key < other.key ? -1 : one.key > other.key ? 1 : 0));

        return manual.find((one) => one.language!.toLowerCase() === asked)
            ?? manual.find((one) => CaptionChoice.primary(one.language!) === CaptionChoice.primary(asked))
            ?? null;
    }

    /**
     * Whether a file has any caption written by a person.
     *
     * @param captions - The captions of the file.
     * @returns Whether it has.
     */
    public static hasManual(captions: readonly ListedCaption[]): boolean {
        return captions.some((one) => one.kind === "caption" && one.origin === "manual");
    }

    private static primary(language: string): string {
        return language.toLowerCase().split("-")[0]!;
    }
}
