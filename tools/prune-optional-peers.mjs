/**
 * Removes from node_modules the packages the lockfile marks as development
 * dependencies that are also optional peers of a production one, such as the
 * Prisma command line. `npm ci --omit=dev` keeps them; the service never loads
 * them, and they would triple the size of the image.
 */
import { readFileSync, rmSync } from "node:fs";

const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const removed = Object.entries(lock.packages)
    .filter(([path, entry]) => path.startsWith("node_modules/") && entry.devOptional === true)
    .map(([path]) => {
        rmSync(path, { recursive: true, force: true });

        return path;
    });

process.stdout.write(`Removed ${removed.length} development packages\n`);
