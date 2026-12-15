import path from "node:path";

const directory = process.env.TEST_DIRECTORY ?? "";

/**
 * The environment of the test process: the database of this run and the keys
 * file written by the tests.
 */
Object.assign(process.env, {
    SERVICE_ENVIRONMENT: "test",
    SERVICE_LOG_LEVEL: process.env.SERVICE_LOG_LEVEL ?? "NONE",
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    PUBLIC_BASE_URL: "http://service.test",
    AUTH_KEYS_FILE: path.join(directory, "keys.json"),
    AUTH_KEYS_RELOAD_SECONDS: "1",
    RATE_LIMIT_PER_MINUTE: "100000",
    WORKER_POLL_MIN_MS: "50",
    WORKER_POLL_MAX_MS: "200",
    FILE_MANAGER_TRANSPORT: "api",
    TRANSCRIPTION_MEDIA_ON_DEMAND: "false",
    FILE_MANAGER_URL: "http://127.0.0.1:58590/fm",
    FILE_MANAGER_KEY: "svk_captioning.test-key-of-the-captioning-service",
    TRANSCRIPTION_URL: "http://127.0.0.1:58590/tr",
    TRANSCRIPTION_KEY: "svk_captioning.test-key-of-the-captioning-service",
    TRANSLATION_URL: "http://127.0.0.1:58590/tl",
    TRANSLATION_KEY: "svk_captioning.test-key-of-the-captioning-service",
    DEFAULT_TARGET_LANGUAGES: "en,fr",
    POLL_INTERVAL_MS: "100",
});
