import type { SegmentBody as TranscriptSegment } from "../../types/events/event.types";

/**
 * Writes segments as WebVTT, SubRip or plain text.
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
