import { createHash } from "node:crypto";
import type { SegmentBody } from "../../types/events/event.types";
import type { FingerprintStream } from "../../types/work/transcript-ready.types";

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
        const stream = SegmentFingerprint.stream();

        stream.add(segments);

        return stream.digest();
    }

    /**
     * A fingerprint fed a few segments at a time, equal to {@link SegmentFingerprint.of}
     * of all of them, so that a long result is checked without holding its parts twice.
     *
     * @returns The stream.
     */
    public static stream(): FingerprintStream {
        const hash = createHash("sha256").update("[");
        let first = true;

        return {
            add: (segments) => {
                for (const segment of segments) {
                    hash.update(`${first ? "" : ","}${JSON.stringify(SegmentFingerprint.canonical(segment))}`);
                    first = false;
                }
            },
            digest: () => hash.update("]").digest("hex"),
        };
    }

    private static canonical(segment: SegmentBody): SegmentBody {
        return { start_ms: segment.start_ms, end_ms: segment.end_ms, text: segment.text, ...(segment.language === undefined ? {} : { language: segment.language }) };
    }
}
