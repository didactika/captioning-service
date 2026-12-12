import { hash } from "@node-rs/argon2";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { PrismaService } from "../../src/database/prisma.service";
import ServiceKeyFormat from "../../src/modules/auth/service-key.format";
import { SCOPES } from "../../src/types/auth/identity.types";

/** A service key made for a test. */
export interface TestKey {
    readonly id: string;
    readonly token: string;
    readonly header: { authorization: string };
}

/** A key to declare in the keys file. */
export interface KeySpec {
    readonly id: string;
    readonly scopes?: readonly string[];
    readonly expiresAt?: string;
}

/**
 * Writes the keys file with these keys and returns their tokens.
 *
 * @param specs - The keys.
 * @returns The keys, with their tokens.
 */
export async function writeKeys(specs: readonly KeySpec[]): Promise<Record<string, TestKey>> {
    const keys: Record<string, TestKey> = {};
    const entries = [];

    for (const spec of specs) {
        const secret = randomBytes(32).toString("base64url");
        const token = ServiceKeyFormat.write(spec.id, secret);

        keys[spec.id] = { id: spec.id, token, header: { authorization: `Bearer ${token}` } };
        entries.push({
            id: spec.id,
            hash: await hash(secret, { algorithm: 2, memoryCost: 4096, timeCost: 1, parallelism: 1 }),
            scopes: spec.scopes ?? [...SCOPES],
            ...(spec.expiresAt ? { expires_at: spec.expiresAt } : {}),
        });
    }

    writeFileSync(process.env.AUTH_KEYS_FILE!, JSON.stringify({ keys: entries }));
    await new Promise((resolve) => setTimeout(resolve, 20));

    return keys;
}

/**
 * Builds the HTTP application as `main.api.ts` does, with the API and the
 * worker modules loaded.
 *
 * @returns The application, ready for `inject`.
 */
export async function createTestApplication(): Promise<NestFastifyApplication> {
    delete process.env.RUNTIME_NAME;

    const { AppModule } = await import("../../src/app.module");
    const adapter = new FastifyAdapter({ bodyLimit: 16 * 1024 * 1024 });
    const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, { logger: false });

    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    return app;
}

/**
 * Empties every table of the service between tests.
 *
 * @param app - The application.
 */
export async function resetDatabase(app: NestFastifyApplication): Promise<void> {
    const prisma = app.get(PrismaService);

    await prisma.$executeRawUnsafe(`TRUNCATE "captioning"."captioning", "captioning"."track", "captioning"."result_part", "operations"."process_queue", "operations"."webservice_log", "operations"."audit_log", "operations"."deleted_record", "resilientmq"."outbox_events", "resilientmq"."inbox_events", "resilientmq"."metric_events" RESTART IDENTITY CASCADE`);
}

/**
 * The events in the outbox, by type without the namespace, oldest first.
 *
 * @param app - The application.
 * @returns The events.
 */
export async function outboxEvents(app: NestFastifyApplication): Promise<{ name: string; payload: Record<string, unknown> }[]> {
    const rows = await app.get(PrismaService).resilientMqOutboxEvent.findMany({ orderBy: { createdAt: "asc" } });

    return rows.map((row) => ({ name: (row.type ?? "").split(".").pop() ?? "", payload: row.payloadJson as Record<string, unknown> }));
}
