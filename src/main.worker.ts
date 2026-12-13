import "reflect-metadata";
import RuntimeContext from "./runtime/runtime-context";
import { ServiceWorker } from "./modules/worker/service.worker";

/**
 * `worker`: the background jobs of every feature and the retention sweep. Several replicas can run together; each job is taken by one.
 *
 * @returns Resolves once the worker has stopped.
 */
async function bootstrap(): Promise<void> {
    const context = await RuntimeContext.create("worker");

    await context.get(ServiceWorker).start();
    await context.close();
}

RuntimeContext.run("Worker", bootstrap);
