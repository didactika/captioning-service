import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import RuntimeSchema from "../../src/config/schemas/runtime.schema";
import { BrokerEnvironmentSchema } from "../../src/config/schemas/broker.schema";

describe("the example environment", () => {
    it("lists every variable a runtime reads, and nothing else", () => {
        const listed = readFileSync(path.join(process.cwd(), ".env.example"), "utf8").split("\n").filter((line) => /^[A-Z_]+=/.test(line)).map((line) => line.split("=")[0]!);
        const read = new Set([...RuntimeSchema.sectionsFor(), BrokerEnvironmentSchema].flatMap((section) => Object.keys(section.shape)));
        const derived = new Set(["DB_HOST", "DB_PORT", "DB_NAME", "DB_USERNAME", "DB_PASSWORD", "FILE_MANAGER_KEY", "TRANSCRIPTION_KEY", "TRANSLATION_KEY"]);

        expect([...read].filter((name) => !listed.includes(name) && !derived.has(name))).toEqual([]);
        expect(listed.filter((name) => !read.has(name))).toEqual([]);
    });
});
