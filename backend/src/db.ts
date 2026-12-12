import { Prisma, PrismaClient } from "@prisma/client";

/**
 * Explicit interactive transaction timeouts sized for hosted PostgreSQL (Supabase)
 * network latency rather than Prisma's short 5s default.
 */
export const INTERACTIVE_TX_OPTIONS = {
  maxWait: 10_000,
  timeout: 20_000
} as const;

export const SERIALIZABLE_TX_OPTIONS = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  ...INTERACTIVE_TX_OPTIONS
} as const;

export const prisma = new PrismaClient({
  log: process.env.NODE_ENV === "production" ? ["warn", "error"] : ["error"],
  transactionOptions: INTERACTIVE_TX_OPTIONS
});

export type DbClient = PrismaClient;

export async function checkDatabaseConnection(db: DbClient): Promise<boolean> {
  try {
    await db.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}
