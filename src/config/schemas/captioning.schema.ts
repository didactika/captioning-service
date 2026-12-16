import { z } from "zod";
import EnvironmentValues from "./environment-values";
import TrackNaming from "../../modules/tracks/track-naming";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * What is captioned and how: whether a new file is captioned on its own, the
 * languages every file gets, how the tracks are named, what a new captioning
 * does with the automatic captions a file already has (a caption put there by
 * a person is never replaced), whether the caption a person wrote in the
 * language of the speech is what the other languages are translated from, how
 * long the file manager is waited for when it is asked for that caption by
 * the bus, how many times a read grant that stopped working is renewed, and
 * how long each stage may go without progress before the captioning is given
 * up on: its order is sent again once, and at the next deadline it fails with
 * `<stage>_timeout`. The stages in the queues of transcription and translation
 * are generous, since those queues can be hours long; every event of progress
 * (`media_requested`, `transcription_started`, a part of a result…) starts the
 * deadline again.
 */
export const CaptioningEnvironmentSchema: EnvironmentSection = {
    shape: {
        AUTO_CAPTION: EnvironmentValues.flag(true),
        CAPTION_MEDIA_TYPES: EnvironmentValues.list(["video/", "audio/"]),
        DEFAULT_TARGET_LANGUAGES: EnvironmentValues.list(),
        CAPTION_KEY_TEMPLATE: z.string().min(1).max(100).default("{language}-auto"),
        CAPTION_LABEL_TEMPLATE: z.string().min(1).max(120).default("{language_name} (auto)"),
        EXISTING_AUTO_CAPTIONS: z.enum(["replace", "keep"]).default("replace"),
        EXISTING_MANUAL_CAPTIONS: z.enum(["use", "ignore"]).default("use"),
        MANUAL_CAPTION_WAIT_SECONDS: EnvironmentValues.integer(300, 1, 86_400),
        MAX_TARGETS: EnvironmentValues.integer(20, 1, 200),
        MEDIA_GRANT_RENEWALS: EnvironmentValues.integer(2, 0, 20),
        TIMEOUT_WAITING_SECONDS: EnvironmentValues.integer(21_600, 60),
        TIMEOUT_TRANSCRIPTION_REQUESTED_SECONDS: EnvironmentValues.integer(259_200, 60),
        TIMEOUT_TRANSCRIBING_SECONDS: EnvironmentValues.integer(43_200, 60),
        TIMEOUT_TRANSCRIBED_SECONDS: EnvironmentValues.integer(21_600, 60),
        TIMEOUT_TRANSLATION_REQUESTED_SECONDS: EnvironmentValues.integer(259_200, 60),
        TIMEOUT_TRANSLATING_SECONDS: EnvironmentValues.integer(43_200, 60),
        TIMEOUT_PUBLISHING_SECONDS: EnvironmentValues.integer(21_600, 60),
    },
    check: (values) => {
        const template = String(values.CAPTION_KEY_TEMPLATE);
        const problems: string[] = [];

        if (!template.includes("{language}")) problems.push("CAPTION_KEY_TEMPLATE must contain {language}, so that every language gets its own track");
        if (!["es", "pt-br"].every((language) => TrackNaming.KEY_PATTERN.test(TrackNaming.key(language, template)))) problems.push("CAPTION_KEY_TEMPLATE must give keys of letters, digits, _ . : -, starting with a letter or a digit");

        return problems;
    },
};
