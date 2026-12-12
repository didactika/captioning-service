import { createHash } from "node:crypto";
import type { SegmentBody } from "../../types/events/event.types";

/**
 * The fingerprint transcription and translation give a list of segments:
 * SHA-256 of their canonical JSON, with the keys in the order `start_ms`,
 * `end_ms`, `text`, `language` (only when present) and no spaces. Checked when
 * the parts of a result are joined, so that a missing or changed part is found.
 */
export default class SegmentFingerprint {
    /**
     * The fingerprint of a list of segments.
     *
     * @param segments - The segments, in order, their keys in any order.
     * @returns The SHA-256, in hexadecimal.
     */
    public static of(segments: readonly SegmentBody[]): string {
        const canonical = segments.map((segment) => ({ start_ms: segment.start_ms, end_ms: segment.end_ms, text: segment.text, ...(segment.language === undefined ? {} : { language: segment.language }) }));

        return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
    }
}
