import { describe, expect, it } from "vitest";
import RenditionChoice from "../../src/modules/work/rendition-choice";

describe("the rendition a captioning reads", () => {
    const original = { key: "original", kind: "original", has_audio: true, size_bytes: 944_211_230 };
    const fallback = (height: number) => ({ key: `play_${height}p`, kind: "video", has_audio: true, size_bytes: null });

    it("takes audio first, then the lowest rendition derived from the original, and the original last", () => {
        expect(RenditionChoice.lightestWithAudio([original, fallback(720), fallback(360), fallback(240)])?.key).toBe("play_240p");
        expect(RenditionChoice.lightestWithAudio([original, fallback(240), { key: "audio", kind: "audio", has_audio: true, size_bytes: 5_000_000 }])?.key).toBe("audio");
        expect(RenditionChoice.lightestWithAudio([original])?.key).toBe("original");
        expect(RenditionChoice.lightestWithAudio([{ key: "play_720p", kind: "video", has_audio: true, size_bytes: 400 }, fallback(240)])?.key).toBe("play_720p");
        expect(RenditionChoice.lightestWithAudio([{ ...fallback(240), has_audio: false }])).toBeUndefined();
    });
});
