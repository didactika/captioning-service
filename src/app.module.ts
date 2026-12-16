import { Module, type DynamicModule, type Type } from "@nestjs/common";
import { ConfigModule } from "./config/config.module";
import { PrismaModule } from "./database/prisma.module";
import { ApiModule } from "./modules/api.module";
import { PublisherModule } from "./modules/events/publisher.module";
import { ReplayModule } from "./modules/orders/replay.module";
import { SubscriberModule } from "./modules/orders/subscriber.module";
import { ExtensionModules } from "./modules/extensions/extension-modules";
import { WorkerModule } from "./modules/worker/worker.module";
import type { RuntimeName } from "./types/config/runtime.types";

/**
 * The modules each process loads. What matters is what is left out: the API
 * never starts a loop, the worker never builds an HTTP server, and the publisher
 * knows nothing of the API.
 */
const MODULES: Record<RuntimeName, (Type | DynamicModule)[]> = {
    api: [ApiModule, ...ExtensionModules.load()],
    worker: [WorkerModule],
    publisher: [PublisherModule],
    subscriber: [SubscriberModule],
    keys: [],
    replay: [ReplayModule],
};

const runtime = process.env.RUNTIME_NAME as RuntimeName | undefined;

/**
 * What every process shares: its configuration and its database. The test
 * process, which names no runtime, loads the API and the worker together.
 */
@Module({
    imports: [ConfigModule, PrismaModule, ...(runtime ? MODULES[runtime] : [ApiModule, WorkerModule])],
})
export class AppModule {}
