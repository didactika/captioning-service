import { describe, expect, it } from "vitest";
import EnvironmentValidator from "../../src/config/environment.validator";
import TrackNaming from "../../src/modules/tracks/track-naming";
import { ExtensionModules } from "../../src/modules/extensions/extension-modules";
import { CaptioningCursorSchema } from "../../src/modules/captionings/captioning.schemas";
import CursorUtils from "../../src/shared/utils/cursor.utils";
import RetryBackoffUtils from "../../src/shared/utils/retry-backoff.utils";
import { Semaphore } from "../../src/shared/utils/semaphore";

describe("the names of the tracks", () => {
    it("fills the templates, the same names as before by default, and refuses a key without the language", () => {
        expect([TrackNaming.key("es", "{language}-auto"), TrackNaming.label("es", "{language_name} (auto)")]).toEqual(["es-auto", "Español (auto)"]);
        expect(TrackNaming.label("und", "{language_name} (auto)")).toBe("und (auto)");
        expect([TrackNaming.key("pt-br", "auto.{language}"), TrackNaming.label("fr", "Sous-titres : {language_name}")]).toEqual(["auto.pt-br", "Sous-titres : Français"]);
        expect(() => EnvironmentValidator.validate("worker", { DATABASE_URL: "postgresql://u:p@db.example.org:5432/service", CAPTION_KEY_TEMPLATE: "auto" })).toThrow("{language}");
        expect(() => EnvironmentValidator.validate("worker", { DATABASE_URL: "postgresql://u:p@db.example.org:5432/service", CAPTION_KEY_TEMPLATE: "{language} auto" })).toThrow("CAPTION_KEY_TEMPLATE");
    });
});

describe("the transports", () => {
    const database = { DATABASE_URL: "postgresql://u:p@db.example.org:5432/service" };

    it("refuses at start a transport without what it needs", () => {
        expect(() => EnvironmentValidator.validate("worker", { ...database, SERVICES_TRANSPORT: "api", FILE_MANAGER_TRANSPORT: "api", FILE_MANAGER_URL: "https://files.example.org" })).toThrow("TRANSCRIPTION_URL");
        expect(() => EnvironmentValidator.validate("worker", { ...database, EVENTS_ENABLED: "false" })).toThrow("EVENTS_ENABLED=false");
        expect(EnvironmentValidator.validate("worker", { ...database, EVENTS_ENABLED: "false", SERVICES_TRANSPORT: "api", FILE_MANAGER_TRANSPORT: "api", FILE_MANAGER_URL: "https://files.example.org", TRANSCRIPTION_URL: "https://transcription.example.org", TRANSLATION_URL: "https://translation.example.org" })).toMatchObject({ SERVICES_TRANSPORT: "api" });
    });

    it("revokes grants by the bus only when asked, and only when the file manager is reached by the bus", () => {
        expect(EnvironmentValidator.validate("subscriber", { ...database, RABBITMQ_URL: "amqps://u:p@broker.example.org/vhost" })).toMatchObject({ FILE_MANAGER_REVOKES_BY_BUS: false });
        expect(EnvironmentValidator.validate("worker", { ...database, FILE_MANAGER_REVOKES_BY_BUS: "true" })).toMatchObject({ FILE_MANAGER_REVOKES_BY_BUS: true, FILE_MANAGER_TRANSPORT: "bus" });
        expect(() => EnvironmentValidator.validate("worker", { ...database, FILE_MANAGER_REVOKES_BY_BUS: "true", FILE_MANAGER_TRANSPORT: "api", FILE_MANAGER_URL: "https://files.example.org" })).toThrow("FILE_MANAGER_REVOKES_BY_BUS needs FILE_MANAGER_TRANSPORT=bus");
    });
});

describe("the environment", () => {
    const base = { DATABASE_URL: "postgresql://u:p@db.example.org:5432/service", PUBLIC_BASE_URL: "https://service.example.org" };

    it("gives defaults and turns lists and flags into values", () => {
        const values = EnvironmentValidator.validate("api", { ...base, AUTH_KEYS_FILE: "/run/secrets/keys.json", CORS_ORIGINS: "https://a.example.org, https://b.example.org", EVENTS_ENABLED: "false" });

        expect(values).toMatchObject({ APP_PORT: 3000, EVENT_NAMESPACE: "captioning", EVENTS_ENABLED: false, CORS_ORIGINS: ["https://a.example.org", "https://b.example.org"] });
    });

    it("fails at once, listing every problem, when it is not usable", () => {
        expect(() => EnvironmentValidator.validate("api", { DATABASE_URL: "mysql://x", PUBLIC_BASE_URL: "nope" })).toThrow(/DATABASE_URL[\s\S]*PUBLIC_BASE_URL/);
        expect(() => EnvironmentValidator.validate("api", base)).toThrow("set AUTH_KEYS_FILE, AUTH_JWT_ISSUER or both");
        expect(() => EnvironmentValidator.validate("api", { ...base, AUTH_JWT_ISSUER: "https://issuer.example.org" })).toThrow("AUTH_JWT_AUDIENCE is required");
        expect(() => EnvironmentValidator.validate("api", { ...base, AUTH_KEYS_FILE: "/k", EVENT_NAMESPACE: "Bad Namespace" })).toThrow("EVENT_NAMESPACE");
    });

    it("asks each runtime only for what it uses", () => {
        expect(EnvironmentValidator.validate("publisher", { DATABASE_URL: base.DATABASE_URL, RABBITMQ_URL: "amqps://u:p@broker.example.org/vhost" })).toMatchObject({ EVENT_EXCHANGE: "events" });
        expect(() => EnvironmentValidator.validate("publisher", { DATABASE_URL: base.DATABASE_URL })).toThrow("RABBITMQ_URL");
        expect(EnvironmentValidator.validate("worker", { DATABASE_URL: base.DATABASE_URL, FILE_MANAGER_URL: "https://files.example.org" })).toMatchObject({ WORKER_CONCURRENCY: 8, SERVICES_TRANSPORT: "bus" });
        expect(EnvironmentValidator.validate("worker", { DATABASE_URL: base.DATABASE_URL })).toMatchObject({ FILE_MANAGER_TRANSPORT: "bus" });
        expect(() => EnvironmentValidator.validate("worker", { DATABASE_URL: base.DATABASE_URL, FILE_MANAGER_TRANSPORT: "api" })).toThrow("FILE_MANAGER_URL");
        expect(EnvironmentValidator.validate("keys", {})).toMatchObject({ SERVICE_NAME: "captioning-service" });
    });
});

describe("small utilities", () => {
    it("writes and reads cursors and refuses foreign ones", () => {
        const cursor = CursorUtils.encode({ created_at: "2026-12-11T09:00:00.000Z", uuid: "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" });

        expect(CursorUtils.decode(cursor, CaptioningCursorSchema)).toEqual({ created_at: "2026-12-11T09:00:00.000Z", uuid: "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" });
        expect(() => CursorUtils.decode("bm90IGpzb24", CaptioningCursorSchema)).toThrow();
        expect(() => CursorUtils.decode(CursorUtils.encode({ created_at: "not a date", uuid: "0d0f4a8e-3c55-4a43-9d57-6f6a1b2c3d4e" }), CaptioningCursorSchema)).toThrow("cursor is not valid.");
        expect(() => CursorUtils.decode(CursorUtils.encode({ created_at: "2026-12-11T09:00:00.000Z", uuid: "x" }), CaptioningCursorSchema)).toThrow("cursor is not valid.");
    });

    it("waits longer after each failed attempt, up to a ceiling", () => {
        for (let attempt = 1; attempt <= 12; attempt++) {
            expect(RetryBackoffUtils.delayMs(attempt)).toBeLessThan(15 * 60 * 1000);
        }

        const from = new Date("2026-12-11T09:00:00.000Z");

        expect(RetryBackoffUtils.nextAttemptAt(1, from).getTime()).toBeGreaterThanOrEqual(from.getTime());
    });

    it("never runs more tasks at once than its limit and keeps the order of results", async () => {
        let running = 0;
        let peak = 0;
        const results = await Semaphore.map([5, 1, 4, 2, 3], 2, async (value) => {
            running++;
            peak = Math.max(peak, running);
            await new Promise((resolve) => setTimeout(resolve, value * 5));
            running--;

            return value * 10;
        });

        expect(results).toEqual([50, 10, 40, 20, 30]);
        expect(peak).toBe(2);
    });

    it("loads no extension unless named, and refuses unknown ones", () => {
        expect(ExtensionModules.load([])).toEqual([]);
        expect(() => ExtensionModules.load(["missing-extension"])).toThrow("there is no extension called missing-extension");
        expect(() => ExtensionModules.load(["../escape"])).toThrow("not a valid module name");
    });
});
