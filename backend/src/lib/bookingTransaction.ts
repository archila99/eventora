import { Prisma } from "@prisma/client";
import { describe, log } from "./log.js";
import { prisma } from "./prisma.js";
import { RequestError } from "./requestError.js";

/** Prisma: can't reach the server, timed out, connection closed, or too many connections. */
const LOST = ["P1001", "P1002", "P1008", "P1011", "P1017", "P2037"];
/** PostgreSQL: connection failures (08), too many connections, shutting down or starting, and frozen transactions. */
const LOST_SQL = /^(08\w{3}|53300|57P0[1-5]|25P03)$/;

/** The database is out of reach for now. Whether a change under way was saved is then unknown, so it is never retried here. */
export function databaseUnavailable(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientInitializationError ||
    error instanceof Prisma.PrismaClientKnownRequestError && LOST.includes(error.code) ||
    LOST_SQL.test(sqlState(error) ?? "") ||
    error instanceof Prisma.PrismaClientUnknownRequestError && /kind: (Closed|Io)|Error in PostgreSQL connection|Server has closed the connection/.test(error.message);
}

export class BookingError extends RequestError {}

function sqlState(error: unknown): string | undefined {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return String(error.meta?.code ?? "");
  }
  // Model queries report some PostgreSQL errors only as text.
  if (error instanceof Prisma.PrismaClientUnknownRequestError) return /code: "(\w{5})"/.exec(error.message)?.[1];
  return undefined;
}

export function retryableTransaction(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034" ||
    ["40P01", "40001"].includes(sqlState(error) ?? "");
}

export function databaseBusy(error: unknown): boolean {
  return retryableTransaction(error) ||
    error instanceof Prisma.PrismaClientKnownRequestError && ["P2028", "P2024"].includes(error.code) ||
    ["55P03", "57014"].includes(sqlState(error) ?? "");
}

// For every change to bookings, events, comments and venues. See locks.ts for the lock order.
// Only callbacks containing transactional DB work belong here: no mail, HTTP, or other side effects.
// Retry only explicit transaction aborts, never errors with an ambiguous commit outcome.
export async function bookingTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
        return work(tx);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 5000, timeout: 10000 });
    } catch (error) {
      if (!retryableTransaction(error) || attempt >= 2) throw error;
      log("warn", "transaction_retry", { attempt: attempt + 1, code: describe(error).code, sqlState: sqlState(error) });
      await new Promise(resolve => setTimeout(resolve, 10 * (attempt + 1)));
    }
  }
}

export type LockedEvent = {
  id: string; capacity: number; status: string; locationId: string; artistId: string;
  startsAt: Date; hiddenAt: Date | null; accountRestrictedAt: Date | null;
};

export async function lockEvent(tx: Prisma.TransactionClient, eventId: string): Promise<LockedEvent> {
  const [event] = await tx.$queryRaw<LockedEvent[]>`
    SELECT id, capacity, status, "locationId", "artistId", "startsAt", "hiddenAt", "accountRestrictedAt" FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
  if (!event) throw new BookingError(404, "Event not found");
  return event;
}

export async function databaseNow(tx: Pick<Prisma.TransactionClient, "$queryRaw">): Promise<Date> {
  // CURRENT_TIMESTAMP is fixed at transaction start, which can precede a long lock wait.
  const [row] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
  return row.now;
}
