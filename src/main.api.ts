import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import RuntimeContext from "./runtime/runtime-context";

/**
 * `api`: the HTTP API v1. It never runs background work.
 *
 * @returns Resolves once the server is listening.
 */
async function bootstrap(): Promise<void> {
    const app = await RuntimeContext.createHttp("api");
    const config = app.get(ConfigService);
    const origins = config.getOrThrow<string[]>("CORS_ORIGINS");
    const port = config.getOrThrow<number>("APP_PORT");

    if (origins.length > 0) {
        app.enableCors({ origin: origins, methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], allowedHeaders: ["authorization", "content-type"], maxAge: 600 });
    }

    await app.listen(port, "0.0.0.0");

    Logger.log(`Listening on port ${port}`, "Api");
}

RuntimeContext.run("Api", bootstrap);
