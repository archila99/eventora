import { repeat } from "../lib/background.js";
import { describe, log } from "../lib/log.js";
import { prisma } from "../lib/prisma.js";
import { expireReservation } from "../services/bookingService.js";

const INTERVAL_MS = 60 * 1000; // every minute

export async function expireReservations() {
  // Bounded batch, using the same database clock as purchase. Other workers may
  // discover these candidates too; the service re-checks under the event lock.
  const expired = await prisma.$queryRaw<Array<{ id: string; eventId: string }>>`
    SELECT id, "eventId" FROM "Reservation"
    WHERE status = 'ACTIVE' AND "expiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC')
    ORDER BY "expiresAt", id LIMIT 200`;
  let count = 0;
  for (const row of expired) {
    try { if (await expireReservation(row.id, row.eventId)) count++; }
    catch (error) { log("error", "expiry_failed", { reservationId: row.id, ...describe(error) }); }
  }
  return count;
}

export const startReservationExpiryJob = () => repeat("expireReservations", INTERVAL_MS, () => expireReservations());
