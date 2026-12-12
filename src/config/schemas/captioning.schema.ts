import { z } from "zod";
import EnvironmentValues from "./environment-values";
import type { EnvironmentSection } from "../../types/config/environment-section.types";

/**
 * What is captioned and how: whether a new file is captioned on its own, the
 * languages every file gets, how the tracks are named, whether a track put
 * there by a person may ever be replaced, and how many times a read grant that
 * stopped working is renewed.
 */
export const CaptioningEnvironmentSchema: EnvironmentSection = {
    shape: {
        AUTO_CAPTION: EnvironmentValues.flag(true),
        CAPTION_MEDIA_TYPES: EnvironmentValues.list(["video/", "audio/"]),
        DEFAULT_TARGET_LANGUAGES: EnvironmentValues.list(),
        CAPTION_KEY_SUFFIX: z.string().regex(/^[a-z0-9_-]{0,20}$/).default("-auto"),
        CAPTION_LABEL_SUFFIX: z.string().max(40).default(" (auto)"),
        REPLACE_MANUAL_CAPTIONS: EnvironmentValues.flag(false),
        MAX_TARGETS: EnvironmentValues.integer(20, 1, 200),
        MEDIA_GRANT_RENEWALS: EnvironmentValues.integer(2, 0, 20),
    },
};
