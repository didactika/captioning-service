import { describe, expect, it } from "vitest";
import { ManualCaptionAnswers } from "../../src/modules/captionings/manual-caption-answers";
import CaptionChoice from "../../src/modules/tracks/caption-choice";
import SubtitleFormats from "../../src/modules/tracks/subtitle-formats";

describe("reading a caption", () => {
    it("reads the cues of a WebVTT caption, without identifiers, settings, notes or markup", () => {
        const caption = "﻿WEBVTT\r\n\r\nSTYLE\r\n::cue { color: white }\r\n\r\n1\r\n00:00:01.000 --> 00:00:04.000 align:center\r\n<v Ana>Welcome &amp; hello\r\nto the first session.</v>\r\n\r\nNOTE reviewed by a person\r\n\r\n01:02.500 --> 01:05.000\r\n1 &lt; 2\r\n\r\n00:01:06.000 --> 00:01:07.000\r\n\r\n";

        expect(SubtitleFormats.parse(caption)).toEqual([
            { start_ms: 1000, end_ms: 4000, text: "Welcome & hello to the first session." },
            { start_ms: 62_500, end_ms: 65_000, text: "1 < 2" },
        ]);
    });

    it("reads a SubRip caption too, and gives nothing for a text that is not a caption", () => {
        expect(SubtitleFormats.parse("1\n00:00:01,200 --> 00:00:04,380\nBienvenidos.\n\n2\n01:00:00,000 --> 01:00:02,000\nFin.\n")).toEqual([
            { start_ms: 1200, end_ms: 4380, text: "Bienvenidos." },
            { start_ms: 3_600_000, end_ms: 3_602_000, text: "Fin." },
        ]);
        expect(SubtitleFormats.parse("This is not a caption.")).toEqual([]);
        expect(SubtitleFormats.parse(SubtitleFormats.vtt([{ start_ms: 0, end_ms: 900, text: "a < b & c" }]))).toEqual([{ start_ms: 0, end_ms: 900, text: "a < b & c" }]);
    });
});

describe("the caption a person wrote in a language", () => {
    const captions = [
        { kind: "caption", key: "es-auto", language: "es", origin: "generated" },
        { kind: "caption", key: "es-mx", language: "es-MX", origin: "manual" },
        { kind: "caption", key: "en", language: "en", origin: "manual" },
        { kind: "chapters", key: "pt", language: "pt", origin: "manual" },
        { kind: "caption", key: "notes", language: null, origin: "manual" },
    ];

    it("is the one in that language, otherwise one in a regional variant, never a generated one or another kind", () => {
        expect(CaptionChoice.manualIn(captions, "EN")?.key).toBe("en");
        expect(CaptionChoice.manualIn(captions, "es")?.key).toBe("es-mx");
        expect(CaptionChoice.manualIn([...captions, { kind: "caption", key: "spanish", language: "es", origin: "manual" }], "es")?.key).toBe("spanish");
        expect(CaptionChoice.manualIn(captions, "pt")).toBeNull();
        expect(CaptionChoice.manualIn(captions, "fr")).toBeNull();
        expect([CaptionChoice.hasManual(captions), CaptionChoice.hasManual(captions.slice(0, 1))]).toEqual([true, false]);
    });

    it("counts as found only with text, and as in the language of the speech only when it is", () => {
        const found = ManualCaptionAnswers.from({ key: "es", language: "es", content: "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHola.\n" });

        expect(found).toEqual({ found: true, key: "es", language: "es", segments: [{ start_ms: 1000, end_ms: 2000, text: "Hola." }] });
        expect(ManualCaptionAnswers.from({ key: "es", language: "es", content: "WEBVTT\n" })).toEqual({ found: false, reason: "empty" });
        expect(ManualCaptionAnswers.from(null)).toEqual({ found: false, reason: "none" });
        expect([ManualCaptionAnswers.isIn(found, "es"), ManualCaptionAnswers.isIn(found, "es-ar"), ManualCaptionAnswers.isIn(found, "pt"), ManualCaptionAnswers.isIn(null, "es")]).toEqual([true, true, false, false]);
    });
});
