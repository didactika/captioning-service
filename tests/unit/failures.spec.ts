import { ConfigService } from "@nestjs/config";
import { describe, expect, it } from "vitest";
import Failures from "../../src/modules/captionings/failures";
import RequestUuids from "../../src/modules/captionings/request-uuids";
import { HttpJsonClient } from "../../src/modules/clients/http-json.client";
import SegmentFingerprint from "../../src/modules/tracks/segment-fingerprint";
import { Dispatcher } from "../../src/modules/work/dispatcher";

describe("the taxonomy of failures", () => {
    it("names every failure <stage>_<cause>, with its stage, without the stage written twice", () => {
        expect(Failures.of("transcription", "transcription_engine_down", "Down.")).toEqual({ stage: "transcription", reason_code: "transcription_engine_down", message: "Down.", retryable: false });
        expect(Failures.of("file_manager", "No Audio!", "None.").reason_code).toBe("file_manager_no_audio");
        expect(Failures.fromCode("file_manager_unavailable", "Down.")).toMatchObject({ stage: "file_manager", reason_code: "file_manager_unavailable", retryable: true });
    });

    it("says retryable only when a new request may succeed, and never for a track", () => {
        expect(Failures.of("transcription", "timeout", "").retryable).toBe(true);
        expect(Failures.of("request", "too_many_languages", "").retryable).toBe(false);
        expect(Failures.remote("translation", { reason_code: "pair_unsupported", message: "", retryable: false }).retryable).toBe(false);
        expect(Failures.ofTrack(Failures.of("publication", "unavailable", ""), "track")).toMatchObject({ retryable: false, cause: "track" });
    });

    it("closes with the reason of the original track when it failed by itself, rather than no_track_stored", () => {
        const tracks = [
            { kind: "translated", language: "en", failure: Failures.ofTrack(Failures.of("translation", "pair_unsupported", "No route."), "track") },
            { kind: "original", language: "es", failure: Failures.ofTrack(Failures.of("publication", "rejected", "Refused."), "track") },
        ];

        expect(Failures.strongest(tracks)).toMatchObject({ stage: "publication", reason_code: "publication_rejected" });
        expect(Failures.strongest([tracks[0]!])).toMatchObject({ reason_code: "translation_pair_unsupported" });
    });
});

describe("the request.uuid sent to another service", () => {
    it("is a UUID version 5 of the captioning, the stage and the renewal, the same every time", () => {
        const captioning = "5b0c9a52-7f1e-4c58-9d0a-2f6f3f1f8a11";

        expect(RequestUuids.of(captioning, "transcription", 0)).toBe(RequestUuids.of(captioning, "transcription", 0));
        expect(RequestUuids.of(captioning, "transcription", 0)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        expect(new Set([RequestUuids.of(captioning, "transcription", 0), RequestUuids.of(captioning, "transcription", 1), RequestUuids.of(captioning, "translation", 0)]).size).toBe(3);
    });
});

describe("the answers of another service", () => {
    const kindOf = (status: number): string => (HttpJsonClient as unknown as { kindOf: (status: number) => string }).kindOf(status);

    it("takes 401 and 403 as a key not accepted, to wait for, and 408 and 425 as busy", () => {
        expect([401, 403].map(kindOf)).toEqual(["denied", "denied"]);
        expect([408, 425, 429, 503].map(kindOf)).toEqual(["busy", "busy", "busy", "busy"]);
        expect([400, 422].map(kindOf)).toEqual(["rejected", "rejected"]);
    });
});

describe("the fingerprint of a result read a page at a time", () => {
    it("is the fingerprint of the whole list", () => {
        const segments = Array.from({ length: 9 }, (_, index) => ({ start_ms: index, end_ms: index + 1, text: `Frase ${index}`, ...(index % 2 ? { language: "en" } : {}) }));
        const stream = SegmentFingerprint.stream();

        stream.add(segments.slice(0, 4));
        stream.add([]);
        stream.add(segments.slice(4));

        expect(stream.digest()).toBe(SegmentFingerprint.of(segments));
        expect(SegmentFingerprint.of([])).toBe("4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945");
    });
});

describe("how often a poll asks", () => {
    const dispatcher = new Dispatcher(new ConfigService({ SERVICES_TRANSPORT: "api", TRANSCRIPTION_EVENT_NAMESPACE: "transcription", TRANSLATION_EVENT_NAMESPACE: "translation", POLL_INTERVAL_MS: 15_000, POLL_MAX_INTERVAL_MS: 600_000, POLL_FALLBACK_MS: 600_000 }), null as never, null as never, null as never, null as never, null as never);

    it("asks every POLL_INTERVAL_MS while the work is young, and a tenth of its age later, up to POLL_MAX_INTERVAL_MS", () => {
        const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();

        expect(dispatcher.pollDelayMs(undefined)).toBe(15_000);
        expect(dispatcher.pollDelayMs(ago(60_000))).toBe(15_000);
        expect(dispatcher.pollDelayMs(ago(1_800_000))).toBeGreaterThanOrEqual(179_900);
        expect(dispatcher.pollDelayMs(ago(86_400_000))).toBe(600_000);
    });
});
