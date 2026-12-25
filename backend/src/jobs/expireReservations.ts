import { repeat } from "../lib/background.js";
import { databaseBusy, databaseUnavailable } from "../lib/bookingTransaction.js";
import { describe, log } from "../lib/log.js";
import { prisma } from "../lib/prisma.js";
import { expireDueOf, expireReservation } from "../services/bookingService.js";

const INTERVAL_MS = 60 * 1000;
/** Reservations per transaction, so that customers of the same event never wait long. */
const BATCH = 25;
/** Events per run. The next run goes on with the rest, oldest first. */
const MAX_EVENTS = 1000;
/** Shorter than the interval, for when every step is slow. */
const MAX_RUN_MS = 45 * 1000;

/**
 * Expires every hold whose time ran out, event by event, and returns how many. Everything it needs to know is in the database, so
 * after a crash or restart the next run simply continues. An event that is in use is left for the next run instead of waited for.
 */
export async function expireReservations(stopping?: AbortSignal): Promise<number> {
  const deadline = Date.now() + MAX_RUN_MS;
  const goOn = () => !stopping?.aborted && Date.now() < deadline;
  // The same database clock as purchases use. Each step checks again under the event's lock.
  const events = await prisma.$queryRaw<Array<{ eventId: string }>>`
    SELECT "eventId" FROM "Reservation"
    WHERE status = 'ACTIVE' AND "expiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC')
    GROUP BY "eventId" ORDER BY min("expiresAt"), "eventId" LIMIT ${MAX_EVENTS}`;
  let count = 0;
  for (const { eventId } of events) {
    try {
      for (let done: number | null = BATCH; done === BATCH && goOn();) {
        done = await expireDueOf(eventId, BATCH);
        count += done ?? 0;
      }
    } catch (error) {
      log("error", "expiry_failed", { eventId, ...describe(error) });
      if (databaseUnavailable(error)) break;
      // One faulty record must not hold up the others of its event.
      if (!databaseBusy(error)) count += await oneByOne(eventId, goOn);
    }
    if (!goOn()) break;
  }
  return count;
}

async function oneByOne(eventId: string, goOn: () => boolean): Promise<number> {
  let count = 0;
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Reservation" WHERE "eventId" = ${eventId} AND status = 'ACTIVE' AND "expiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC')
    ORDER BY "expiresAt", id LIMIT 200`;
  for (const { id } of rows) {
    if (!goOn()) break;
    try {
      if (await expireReservation(id, eventId)) count++;
    } catch (error) {
      log("error", "expiry_failed", { reservationId: id, ...describe(error) });
    }
  }
  return count;
}

export const startReservationExpiryJob = () => repeat("expireReservations", INTERVAL_MS, expireReservations);
