/**
 * How a caption track is named in the file manager: its key is the language
 * followed by `CAPTION_KEY_SUFFIX` (`es-auto`), and its label the name of the
 * language in that language followed by `CAPTION_LABEL_SUFFIX` (`Español (auto)`).
 */
export default class TrackNaming {
    /**
     * The key of a track.
     *
     * @param language - The language of the track.
     * @param suffix - `CAPTION_KEY_SUFFIX`.
     * @returns The key.
     */
    public static key(language: string, suffix: string): string {
        return `${language}${suffix}`;
    }

    /**
     * The label of a track.
     *
     * @param language - The language of the track.
     * @param suffix - `CAPTION_LABEL_SUFFIX`.
     * @returns The label.
     */
    public static label(language: string, suffix: string): string {
        const name = TrackNaming.nameOf(language);

        return `${name.charAt(0).toLocaleUpperCase(language)}${name.slice(1)}${suffix}`;
    }

    private static nameOf(language: string): string {
        try {
            return new Intl.DisplayNames([language], { type: "language" }).of(language) ?? language;
        } catch {
            return language;
        }
    }
}
