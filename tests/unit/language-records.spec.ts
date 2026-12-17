import { describe, expect, it } from "vitest";
import type { Track } from "@prisma/client";
import CaptioningViews from "../../src/modules/captionings/captioning.views";
import RequestUuids from "../../src/modules/captionings/request-uuids";

const CAPTIONING = "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11";

describe("the uuid of a language", () => {
    it("is a UUID version 5 of the captioning and the language, the same every time", () => {
        expect(RequestUuids.language(CAPTIONING, "en")).toBe("9d9f5ab4-f18f-52f4-a742-78cd51f6261a");
        expect(RequestUuids.language(CAPTIONING, "en")).toBe(RequestUuids.language(CAPTIONING, "en"));
        expect(RequestUuids.language(CAPTIONING, "en")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        expect(RequestUuids.language(CAPTIONING, "fr")).not.toBe(RequestUuids.language(CAPTIONING, "en"));
        expect(RequestUuids.language("6c1d0b63-8f2e-4d69-ae1b-3f7a0c2e1d4b", "en")).not.toBe(RequestUuids.language(CAPTIONING, "en"));
    });

    it("names a new translation for every attempt of a language, never the translation of the captioning", () => {
        const first = RequestUuids.retranslation(CAPTIONING, "fr", 2);

        expect(RequestUuids.retranslation(CAPTIONING, "fr", 2)).toBe(first);
        expect(RequestUuids.retranslation(CAPTIONING, "fr", 3)).not.toBe(first);
        expect(RequestUuids.retranslation(CAPTIONING, "fr", 2, 1)).not.toBe(first);
        expect(RequestUuids.retranslation(CAPTIONING, "en", 2)).not.toBe(first);
        expect(first).not.toBe(RequestUuids.of(CAPTIONING, "translation", 0));
    });
});

describe("the view of a language", () => {
    it("shows its uuid, history, attempts, translation and whether its text is kept", () => {
        const track = {
            captioningUuid: CAPTIONING,
            language: "fr",
            uuid: RequestUuids.language(CAPTIONING, "fr"),
            kind: "translated",
            status: "PENDING",
            history: [{ status: "pending", at: "2026-12-11T09:02:17.500Z" }, { status: "failed", at: "2026-12-11T09:02:29.000Z", reason: "translation_engine_unavailable" }, { status: "pending", at: "2026-12-11T10:00:00.000Z", reason: "retry_requested" }],
            content: null,
            sha256: null,
            model: null,
            key: null,
            failure: null,
            storedAt: null,
            storeAttempts: 0,
            attempts: 2,
            translationUuid: RequestUuids.retranslation(CAPTIONING, "fr", 2),
        } as Track;

        expect(CaptioningViews.language(track)).toEqual({
            uuid: RequestUuids.language(CAPTIONING, "fr"),
            language: "fr",
            kind: "translated",
            status: "pending",
            key: null,
            model: null,
            sha256: null,
            failure: null,
            attempts: 2,
            translation: { uuid: RequestUuids.retranslation(CAPTIONING, "fr", 2) },
            content_kept: false,
            history: track.history,
            stored_at: null,
        });
        expect(CaptioningViews.language({ ...track, content: "WEBVTT\n", history: null } as unknown as Track)).toMatchObject({ content_kept: true, history: [] });
    });
});
