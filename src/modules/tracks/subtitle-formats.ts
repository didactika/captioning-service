import type { SegmentBody as TranscriptSegment } from "../../types/events/event.types";

/**
 * Writes segments as WebVTT, SubRip or plain text, and reads the segments of
 * a caption written as WebVTT or SubRip.
 */
export default class SubtitleFormats {
    /**
     * WebVTT. A segment in a language other than the main one is marked with a `lang` span.
     *
     * @param segments - The segments.
     * @returns The file.
     */
    public static vtt(segments: readonly TranscriptSegment[]): string {
        const cues = segments.map((segment) => {
            const text = segment.language ? `<lang ${segment.language}>${SubtitleFormats.escape(segment.text)}</lang>` : SubtitleFormats.escape(segment.text);

            return `${SubtitleFormats.time(segment.start_ms, ".")} --> ${SubtitleFormats.time(segment.end_ms, ".")}\n${text}`;
        });

        return `WEBVTT\n\n${cues.join("\n\n")}${cues.length > 0 ? "\n" : ""}`;
    }

    /**
     * SubRip.
     *
     * @param segments - The segments.
     * @returns The file.
     */
    public static srt(segments: readonly TranscriptSegment[]): string {
        return segments
            .map((segment, index) => `${index + 1}\n${SubtitleFormats.time(segment.start_ms, ",")} --> ${SubtitleFormats.time(segment.end_ms, ",")}\n${segment.text}\n`)
            .join("\n");
    }

    /**
     * Plain text, one segment per line.
     *
     * @param segments - The segments.
     * @returns The text.
     */
    public static text(segments: readonly TranscriptSegment[]): string {
        return segments.map((segment) => segment.text).join("\n");
    }

    /**
     * Reads the cues of a WebVTT or SubRip caption as segments: the times of
     * each cue and its text on one line, without markup. Notes, styles,
     * regions, cue identifiers and settings are left out, and so is a cue
     * without text or whose times cannot be read.
     *
     * @param content - The caption.
     * @returns The segments, in the order of the caption.
     */
    public static parse(content: string): TranscriptSegment[] {
        const segments: TranscriptSegment[] = [];

        for (const block of content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
            const lines = block.split("\n");
            const timing = lines.findIndex((line) => line.includes("-->"));

            if (timing < 0) continue;

            const [from, to] = lines[timing]!.split("-->").map((part) => SubtitleFormats.milliseconds(part));
            const text = SubtitleFormats.plain(lines.slice(timing + 1).join(" "));

            if (from === null || to === null || from === undefined || to === undefined || text.length === 0) continue;

            segments.push({ start_ms: from, end_ms: Math.max(to, from), text });
        }

        return segments;
    }

    /**
     * The time at the start of a text, written as `HH:MM:SS.mmm`, `MM:SS.mmm` or with a comma.
     *
     * @param text - The text, which may go on after the time.
     * @returns The time in milliseconds, or `null` when there is none.
     */
    private static milliseconds(text: string): number | null {
        const match = /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{3})/.exec(text);

        return match ? Number(match[1] ?? 0) * 3_600_000 + Number(match[2]) * 60_000 + Number(match[3]) * 1000 + Number(match[4]) : null;
    }

    /**
     * The text of a cue without its markup and with its entities read.
     *
     * @param text - The text of the cue.
     * @returns The plain text.
     */
    private static plain(text: string): string {
        return text
            .replace(/<[^>]*>/g, "")
            .replaceAll("&lt;", "<")
            .replaceAll("&gt;", ">")
            .replaceAll("&nbsp;", " ")
            .replaceAll("&lrm;", "")
            .replaceAll("&rlm;", "")
            .replaceAll("&amp;", "&")
            .replace(/\s+/g, " ")
            .trim();
    }

    /**
     * A time as `HH:MM:SS.mmm`.
     *
     * @param milliseconds - The time.
     * @param separator - Before the milliseconds: `.` for WebVTT, `,` for SubRip.
     * @returns The time.
     */
    private static time(milliseconds: number, separator: string): string {
        const total = Math.max(0, Math.round(milliseconds));
        const hours = Math.floor(total / 3_600_000);
        const minutes = Math.floor((total % 3_600_000) / 60_000);
        const seconds = Math.floor((total % 60_000) / 1000);
        const rest = total % 1000;

        return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}${separator}${String(rest).padStart(3, "0")}`;
    }

    /**
     * Escapes the characters WebVTT reads as markup.
     *
     * @param text - The text.
     * @returns The escaped text.
     */
    private static escape(text: string): string {
        return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    }
}
