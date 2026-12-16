import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { Pool } from "pg";
import DatabaseUrlUtils from "../shared/utils/database-url.utils";
import { registerPrismaClient } from "./transaction-context";
import type { PrismaLogEvent } from "../types/database/prisma.types";

/** How many times startup tries to reach the database before giving up. */
const CONNECTION_ATTEMPTS = 5;

/** How long to wait after the first failed attempt, doubling from there. */
const FIRST_RETRY_DELAY_MS = 500;

/** How long an interactive transaction may wait for a pooled connection. */
const DEFAULT_TRANSACTION_MAX_WAIT_MS = 30_000;

/** How long an interactive transaction may run. */
const DEFAULT_TRANSACTION_TIMEOUT_MS = 300_000;

/**
 * Reads a positive integer from the environment, or falls back.
 *
 * @param value - What the environment holds, if anything.
 * @param fallback - What to use when it holds nothing usable.
 * @returns The configured value or the fallback.
 */
function positiveInteger(value: string | undefined, fallback: number): number {
    const parsed = Number(value);

    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * The Prisma 7 client of the service, backed by `@prisma/adapter-pg` and
 * connected and disconnected with the application context. Its pool takes
 * its size, its wait and `jit=off` from the connection string
 * ({@link DatabaseUrlUtils.poolOptions}).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
    private static instance: PrismaService | null = null;

    private readonly logger = new Logger(PrismaService.name);
    private readonly pool: Pool;

    public constructor() {
        const connectionString = DatabaseUrlUtils.ensure();
        const pool = new Pool({ connectionString, ...DatabaseUrlUtils.poolOptions(connectionString) });
        const adapter = new PrismaPg(pool);

        super({
            adapter,
            log: [
                { emit: "event", level: "warn" },
                { emit: "event", level: "error" },
            ],
            transactionOptions: {
                maxWait: positiveInteger(
                    process.env.DB_TRANSACTION_MAX_WAIT_MS,
                    DEFAULT_TRANSACTION_MAX_WAIT_MS,
                ),
                timeout: positiveInteger(
                    process.env.DB_TRANSACTION_TIMEOUT_MS,
                    DEFAULT_TRANSACTION_TIMEOUT_MS,
                ),
            },
        });

        this.pool = pool;
        registerPrismaClient(this);
        PrismaService.instance = this;

        this.$on("warn" as never, (event: PrismaLogEvent) => this.logger.warn(event.message));
        this.$on("error" as never, (event: PrismaLogEvent) => this.logger.error(event.message));
    }

    /**
     * The client of this process.
     *
     * For code declared before the application is built, which cannot
     * receive the service by injection.
     *
     * @returns The client.
     * @throws Error when the application has not been built yet.
     */
    public static current(): PrismaService {
        if (!PrismaService.instance) throw new Error("The database client has not been created yet");

        return PrismaService.instance;
    }

    /**
     * Connects before anything is asked of the database.
     *
     * @returns Resolves once connected.
     * @throws Error when the database cannot be reached after every attempt.
     */
    public async onModuleInit(): Promise<void> {
        for (let attempt = 1; attempt <= CONNECTION_ATTEMPTS; attempt++) {
            try {
                await this.$connect();

                return;
            } catch (error) {
                if (attempt === CONNECTION_ATTEMPTS) throw error;

                const delay = FIRST_RETRY_DELAY_MS * 2 ** (attempt - 1);

                this.logger.warn(
                    `Database unreachable, retrying in ${delay}ms (${attempt}/${CONNECTION_ATTEMPTS})`,
                );

                await new Promise((resolve) => setTimeout(resolve, delay));
            }
        }
    }

    /**
     * Closes the connection and pool when the process shuts down.
     *
     * @returns Resolves once disconnected.
     */
    public async onModuleDestroy(): Promise<void> {
        await this.$disconnect();
        await this.pool.end();
    }
}
