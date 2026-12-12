import { AsyncLocalStorage } from "node:async_hooks";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { DatabaseClient } from "../types/database/transaction-context.types";

const transactionStorage = new AsyncLocalStorage<Prisma.TransactionClient>();
let rootClient: PrismaClient | null = null;

/**
 * Registers the singleton PrismaClient instance for ambient lookups outside DI.
 */
export function registerPrismaClient(client: PrismaClient): void {
    rootClient = client;
}

/**
 * Returns the registered root PrismaClient, throwing if it has not booted yet.
 */
export function requirePrismaClient(): PrismaClient {
    if (!rootClient) {
        throw new Error("The database client has not been created yet");
    }

    return rootClient;
}

/**
 * Returns the active interactive transaction client when executing inside
 * `runTransaction`, or undefined otherwise.
 */
export function getActiveTransaction(): Prisma.TransactionClient | undefined {
    return transactionStorage.getStore();
}

/**
 * Returns the ambient transaction client if inside a transaction, or falls back
 * to the singleton PrismaClient (or optional explicit client).
 */
export function activeClient(fallback?: PrismaClient): DatabaseClient {
    return transactionStorage.getStore() ?? fallback ?? requirePrismaClient();
}

/**
 * Runs a callback inside a Prisma interactive transaction propagated through
 * AsyncLocalStorage, reusing an outer transaction when already active.
 */
export async function runTransaction<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
    options?: { maxWait?: number; timeout?: number },
): Promise<T> {
    const existing = transactionStorage.getStore();
    if (existing) {
        return work(existing);
    }

    const client = requirePrismaClient();

    return client.$transaction(
        async (tx) => transactionStorage.run(tx, () => work(tx)),
        options,
    );
}
