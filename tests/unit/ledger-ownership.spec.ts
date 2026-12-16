import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Every TypeScript file under a folder. */
function files(folder: string): string[] {
    return readdirSync(folder).flatMap((name) => {
        const full = path.join(folder, name);

        return statSync(full).isDirectory() ? files(full) : full.endsWith(".ts") ? [full] : [];
    });
}

describe("who writes the state of a captioning", () => {
    it("is the ledger alone: no other file updates a captioning or a track, nor creates tracks", () => {
        const writes = /\b(captioning|track)\.(update|updateMany|upsert|createMany|create|delete|deleteMany)\(|UPDATE\s+"captioning"\."(captioning|track)"/;
        const allowed = new Set([path.join("src", "modules", "captionings", "captioning-ledger.ts")]);
        const offenders = files(path.join(process.cwd(), "src"))
            .map((file) => path.relative(process.cwd(), file))
            .filter((file) => !allowed.has(file) && writes.test(readFileSync(file, "utf8")));

        expect(offenders).toEqual([]);
    });
});
