import type { Prisma, PrismaClient } from "@prisma/client";

/** The Prisma client, or the client of the transaction in progress. */
export type DatabaseClient = PrismaClient | Prisma.TransactionClient;
