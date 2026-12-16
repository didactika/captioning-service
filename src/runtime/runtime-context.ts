import { Logger, type INestApplicationContext } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import qs from "qs";
import type { RawServerDefault } from "fastify";
import LoggingConfig from "../config/logging.config";
import CredentialFirst from "../modules/auth/credential-first";
import SecurityHeaders from "../shared/http/security-headers";
import type { RuntimeName } from "../types/config/runtime.types";

/**
 * How every entry point of the service starts and dies.
 *
 * One image runs several processes, one per `src/main.<name>.ts`. Each of them
 * has to do the same three things in the same order, and the order is the
 * whole rule:
 *
 * 1. Name its runtime in `RUNTIME_NAME`, because `app.module.ts` reads that
 *    name **at import** to decide which modules to load and the environment
 *    validator reads it to decide which variables to require.
 * 2. Configure logging, before anything is logged and before Nest builds a
 *    logger of its own.
 * 3. Only then import `app.module.ts` and build the context.
 */
export default class RuntimeContext {
    /**
     * Builds the application context of a runtime without an HTTP server.
     *
     * Shutdown hooks are left to the caller: a worker orders its own shutdown,
     * and the framework's hooks would disconnect the database while it is still
     * writing back.
     *
     * @param runtime - The process being started.
     * @returns The application context, with only that runtime's modules.
     */
    public static async create(runtime: RuntimeName): Promise<INestApplicationContext> {
        const { AppModule } = await RuntimeContext.prepare(runtime);

        return await NestFactory.createApplicationContext(AppModule, { bufferLogs: false });
    }

    /**
     * Builds the HTTP application of a runtime.
     *
     * Unlike the workers, an HTTP process has nothing of its own to finish on a
     * signal beyond the requests in flight, so the framework's shutdown hooks
     * are enabled: they stop accepting connections before the database closes.
     *
     * @param runtime - The process being started.
     * @returns The HTTP application, not yet listening.
     */
    public static async createHttp(runtime: RuntimeName): Promise<NestFastifyApplication> {
        const { AppModule } = await RuntimeContext.prepare(runtime);
        const app = await NestFactory.create<NestFastifyApplication>(AppModule, RuntimeContext.httpAdapter(), { bufferLogs: false });

        RuntimeContext.configureHttp(app);
        app.enableShutdownHooks();

        return app;
    }

    /**
     * The Fastify adapter of the HTTP API: query strings read with `qs`, the
     * largest body `BODY_LIMIT_BYTES`, and the proxy trusted when `TRUST_PROXY` says so.
     *
     * @returns The adapter.
     */
    public static httpAdapter(): FastifyAdapter {
        return new FastifyAdapter({
            routerOptions: { querystringParser: (str: string) => qs.parse(str) },
            bodyLimit: RuntimeContext.bodyLimit(),
            trustProxy: process.env.TRUST_PROXY === "true",
        });
    }

    /**
     * What the HTTP API does to every request before its route: the headers
     * of every answer, the credential checked before a body is read, and the
     * bodies it reads. A body is JSON only (any other type is answered
     * `415`), and an empty body with `Content-Type: application/json`, as
     * some clients send with `GET` or `DELETE`, is no body rather than
     * invalid JSON. Applied before the application starts, by the API and by
     * the tests alike.
     *
     * @param app - The HTTP application, not yet initialised.
     */
    public static configureHttp(app: NestFastifyApplication): void {
        const fastify = app.getHttpAdapter().getInstance();
        const json = fastify.getDefaultJsonParser("error", "error");

        SecurityHeaders.apply(app);
        CredentialFirst.apply(app);
        fastify.removeContentTypeParser("text/plain");
        app.useBodyParser<RawServerDefault>("application/json", { bodyLimit: RuntimeContext.bodyLimit() }, (request, body, done) => {
            if (body.length === 0) {
                done(null, undefined);

                return;
            }

            json(request, body as unknown as string, done);
        });
    }

    /**
     * The largest body the API reads, `BODY_LIMIT_BYTES`.
     *
     * @returns Bytes.
     */
    private static bodyLimit(): number {
        return Number(process.env.BODY_LIMIT_BYTES ?? 16 * 1024 * 1024);
    }

    /**
     * Runs an entry point, and exits non-zero when it throws.
     *
     * @param label - The logging context of the entry point.
     * @param bootstrap - What the entry point does.
     */
    public static run(label: string, bootstrap: () => Promise<void>): void {
        bootstrap().catch((error: unknown) => {
            Logger.error(
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error.stack : undefined,
                label,
            );

            process.exit(1);
        });
    }

    /**
     * Runs something once, on the first of these signals.
     *
     * For a process that orders its own shutdown: the consumer has to stop
     * taking messages and finish the ones it holds before the database it
     * writes them to is disconnected, and hooks that all run at once give no
     * such order.
     *
     * @param signals - The signals to stop on.
     * @param stop - What to do when one arrives.
     * @returns Resolves once the stopping has finished.
     */
    public static async stopOn(
        signals: readonly NodeJS.Signals[],
        stop: (signal: NodeJS.Signals) => Promise<void>,
    ): Promise<void> {
        await new Promise<void>((resolve) => {
            let stopping = false;

            for (const signal of signals) {
                process.on(signal, () => {
                    if (stopping) return;

                    stopping = true;

                    stop(signal)
                        .catch((error: unknown) => {
                            Logger.error(
                                error instanceof Error ? error.message : String(error),
                                error instanceof Error ? error.stack : undefined,
                                "Shutdown",
                            );
                        })
                        .finally(resolve);
                });
            }
        });
    }

    /**
     * Names the runtime, configures logging and only then imports the module tree.
     *
     * @param runtime - The process being started.
     * @returns The application module, loaded for that runtime.
     */
    private static async prepare(runtime: RuntimeName): Promise<typeof import("../app.module")> {
        process.env.RUNTIME_NAME = runtime;

        LoggingConfig.configure();

        return await import("../app.module");
    }
}
