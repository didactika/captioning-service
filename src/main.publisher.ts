import "reflect-metadata";
import RuntimeContext from "./runtime/runtime-context";
import { EventPublisherService } from "./modules/events/event-publisher.service";

/**
 * `publisher`: sends the facts of the outbox to the broker. Not needed when
 * `EVENTS_ENABLED` is false.
 *
 * @returns Resolves once the publisher has stopped.
 */
async function bootstrap(): Promise<void> {
    const context = await RuntimeContext.create("publisher");

    await context.get(EventPublisherService).start();
    await RuntimeContext.stopOn(["SIGINT", "SIGTERM"], async () => await context.close());
}

RuntimeContext.run("Publisher", bootstrap);
