import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ReviewItemsSchema, ReviewRangesSchema, TranscriptionCompletedSchema, TranslationCompletedSchema } from "../../src/modules/captionings/captioning.schemas";
import RequestUuids from "../../src/modules/captionings/request-uuids";

const ENVELOPE = { uuid: "9f1e2d3c-4b5a-4968-8776-5a4b3c2d1e0f", fired_at: "2026-12-11T09:02:17.400Z", request: { uuid: "7e9da412-2210-4f4f-a9aa-9cb56ba79f0c" } };

describe("what the other services report for review", () => {
    it("reads a transcription without review, or with a null one, as nothing to review, and drops the fields it does not know", () => {
        const transcript = { language: "es", segment_count: 0, sha256: "0".repeat(64), part: { index: 0, count: 1 }, segments: [] };

        expect(TranscriptionCompletedSchema.parse({ ...ENVELOPE, transcript }).transcript.review).toEqual([]);
        expect(TranscriptionCompletedSchema.parse({ ...ENVELOPE, transcript: { ...transcript, review: null } }).transcript.review).toEqual([]);
        expect(TranscriptionCompletedSchema.parse({ ...ENVELOPE, transcript: { ...transcript, review: [{ start_ms: 1833400, end_ms: 1845100, reason: "repetition", words: 40 }] } }).transcript.review).toEqual([{ start_ms: 1833400, end_ms: 1845100, reason: "repetition" }]);
    });

    it("reads a translation without review as nothing to review", () => {
        const target = { language: "en", routes: [], item_count: 0, sha256: "0".repeat(64), part: { index: 0, count: 1 }, content: { type: "segments", items: [] } };

        expect(TranslationCompletedSchema.parse({ ...ENVELOPE, target }).target.review).toEqual([]);
        expect(TranslationCompletedSchema.parse({ ...ENVELOPE, target: { ...target, review: [{ index: 3, reason: "broken" }] } }).target.review).toEqual([{ index: 3, reason: "broken" }]);
    });

    it("reads the answers of the API the same way", () => {
        expect(ReviewRangesSchema.parse(undefined)).toEqual([]);
        expect(ReviewItemsSchema.parse(undefined)).toEqual([]);
        expect(() => ReviewItemsSchema.parse([{ index: -1, reason: "broken" }])).toThrow();
    });

    it("names the requests of a captioning sent back to the transcription anew, and keeps the names of the first round", () => {
        const captioning = randomUUID();

        expect(RequestUuids.of(captioning, "transcription", 0, 0)).toBe(RequestUuids.of(captioning, "transcription", 0));
        expect(new Set([RequestUuids.of(captioning, "transcription", 0), RequestUuids.of(captioning, "transcription", 0, 1), RequestUuids.of(captioning, "transcription", 0, 2), RequestUuids.of(captioning, "translation", 0, 1)]).size).toBe(4);
    });
});
