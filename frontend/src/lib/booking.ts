import { ApiError, outcomeUnknown, reservations, tickets, type Reservation } from "../api";
import { count } from "./utils";
import { clock } from "./dates";

export type ReserveResult = { ok: true; expiresAt: string; text: string } | { ok: false; text: string };

/** Reserves tickets. If the reply gets lost, it finds out what the server holds instead of guessing. */
export async function reserveTickets(eventId: string, quantity: number): Promise<ReserveResult> {
  try {
    const { expiresAt } = await reservations.create({ eventId, quantity });
    return { ok: true, expiresAt, text: `Reservation created. Complete the purchase before ${clock(expiresAt)}.` };
  } catch (err) {
    // Perhaps this or an earlier request did reach the server. What is held there decides.
    const existing = err instanceof ApiError && err.data.code === "RESERVATION_EXISTS" ? (err.data.reservation as Reservation)
      : outcomeUnknown(err) ? await reservations.heldFor(eventId).catch(() => undefined) : undefined;
    if (existing) return { ok: true, expiresAt: existing.expiresAt, text: `You are holding ${count(existing.quantity, "ticket")} for this event until ${clock(existing.expiresAt)}.` };
    if (outcomeUnknown(err)) return { ok: false, text: "We could not confirm your reservation. You can try again: nothing is reserved twice." };
    return { ok: false, text: err instanceof Error ? err.message : "Reservation failed" };
  }
}

/** Buys what is reserved and returns the ticket IDs. Its error is ready to be shown. */
export async function buyReservation(id: string): Promise<string[]> {
  try {
    return (await tickets.purchase(id)).tickets.map((t) => t.id);
  } catch (err) {
    // The purchase may have been saved although its reply got lost.
    const now = outcomeUnknown(err) ? await reservations.get(id).catch(() => undefined) : undefined;
    if (now?.status === "CONVERTED") return now.tickets.map((t) => t.id);
    throw outcomeUnknown(err) ? new Error("We could not confirm your purchase. You can try again: nothing is bought twice.") : err;
  }
}
