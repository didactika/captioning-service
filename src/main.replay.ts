import "reflect-metadata";
import { parseArgs } from "node:util";
import RuntimeContext from "./runtime/runtime-context";
import { DeadLetterReplay } from "./modules/orders/dead-letter-replay";

/**
 * `replay`: sends the messages of the dead-letter queue of the subscriber back
 * to its queue, and exits. Run by hand, never by a deployment, once what made
 * them fail is mended (a database that was down, a key that was missing).
 *
 *     node dist/main.replay.js [--limit 1000] [--type transcription.transcription_completed]
 *
 * @returns Resolves once the messages are back.
 */
async function bootstrap(): Promise<void> {
    const { values } = parseArgs({ options: { limit: { type: "string" }, type: { type: "string" } } });
    const limit = Number(values.limit ?? 1000);

    if (!Number.isInteger(limit) || limit < 1) throw new Error("--limit takes a whole number of messages, 1 or more");

    const context = await RuntimeContext.create("replay");

    try {
        const report = await context.get(DeadLetterReplay).replay({ limit, ...(values.type ? { type: values.type } : {}) });

        process.stdout.write(`${JSON.stringify(report)}\n`);
    } finally {
        await context.close();
    }
}

RuntimeContext.run("Replay", bootstrap);
