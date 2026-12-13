/**
 * How an automatic caption track is named in the file manager, from two
 * templates: `CAPTION_KEY_TEMPLATE` gives its key (`{language}-auto` gives
 * `es-auto`) and `CAPTION_LABEL_TEMPLATE` its label (`{language_name} (auto)`
 * gives `Español (auto)`). In both, `{language}` is the language code and
 * `{language_name}` the name of the language in that language, capitalised.
 */
export default class TrackNaming {
    /** What a key may be once its template is filled, as the file manager accepts it. */
    public static readonly KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/;

    /**
     * The key of a track.
     *
     * @param language - The language of the track.
     * @param template - `CAPTION_KEY_TEMPLATE`.
     * @returns The key.
     */
    public static key(language: string, template: string): string {
        return TrackNaming.fill(template, language);
    }

    /**
     * The label of a track.
     *
     * @param language - The language of the track.
     * @param template - `CAPTION_LABEL_TEMPLATE`.
     * @returns The label.
     */
    public static label(language: string, template: string): string {
        return TrackNaming.fill(template, language);
    }

    /**
     * Fills a template.
     *
     * @param template - The template, with `{language}` and `{language_name}`.
     * @param language - The language code.
     * @returns The text.
     */
    public static fill(template: string, language: string): string {
        const name = TrackNaming.nameOf(language);
        const capitalised = `${name.charAt(0).toLocaleUpperCase(language)}${name.slice(1)}`;

        return template.replaceAll("{language_name}", capitalised).replaceAll("{language}", language);
    }

    private static nameOf(language: string): string {
        try {
            const name = new Intl.DisplayNames([language], { type: "language" }).of(language) ?? language;

            return name.toLowerCase() === "root" ? language : name;
        } catch {
            return language;
        }
    }
}
