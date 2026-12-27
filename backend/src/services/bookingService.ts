import type { Prisma } from "@prisma/client";
import { lockActor } from "../lib/locks.js";
import { authorize, canCancelEvent, canChangeCapacity, canPurchaseReservation, canRefundTicket, canReserveEvent, ownsReservation } from "../lib/policy.js";
import { prisma, utc } from "../lib/prisma.js";
import { auditLog } from "../lib/audit.js";
import { BookingError, bookingTransaction, databaseNow, lockEvent } from "../lib/bookingTransaction.js";
import { bookedEvent, forCustomer } from "./eventView.js";
import { MAX_TICKETS_PER_USER_PER_EVENT, MIN_TICKETS_PER_RESERVATION, RESERVATION_EXPIRY_MINUTES } from "../constants.js";

// Lock order: User -> Event -> Reservation (id order for batches) -> Ticket -> Location; see locks.ts.
// Reads before the Event lock are discovery only; state is re-read after acquiring it.
const occupied = ["RESERVED", "SOLD"];

async function lockReservation(tx: Prisma.TransactionClient, id: string) {
  const [row] = await tx.$queryRaw<Array<{ id: string; eventId: string; userId: string; status: string; expiresAt: Date; quantity: number }>>`
    SELECT id, "eventId", "userId", status, "expiresAt", quantity FROM "Reservation" WHERE id = ${id} FOR UPDATE`;
  return row;
}

async function expireLocked(tx: Prisma.TransactionClient, row: { id: string; userId: string }) {
  await tx.reservation.update({ where: { id: row.id }, data: { status: "EXPIRED" } });
  await tx.ticket.updateMany({ where: { reservationId: row.id, status: "RESERVED" }, data: { status: "EXPIRED" } });
  await tx.verificationCode.deleteMany({ where: { reservationId: row.id } });
  await auditLog("RESERVATION_EXPIRED", "Reservation", row.id, row.userId, undefined, tx);
}

/**
 * Expires holds of a locked event whose time ran out, those of `firstUserId` first. Returns how many. Each holds at least one
 * ticket, so a few are enough to know whether one more reservation fits; the job does the rest.
 */
async function expireDue(tx: Prisma.TransactionClient, eventId: string, now: Date, limit: number, firstUserId = "") {
  const due = await tx.$queryRaw<Array<{ id: string; userId: string }>>`
    SELECT id, "userId" FROM "Reservation" WHERE "eventId" = ${eventId} AND status = 'ACTIVE' AND "expiresAt" <= ${utc(now)}
    ORDER BY ("userId" = ${firstUserId}) DESC, "expiresAt", id LIMIT ${limit} FOR UPDATE`;
  for (const row of due) await expireLocked(tx, row);
  return due.length;
}

export async function createReservation(eventId: string, userId: string, quantity: number) {
  if (!Number.isInteger(quantity) || quantity < MIN_TICKETS_PER_RESERVATION || quantity > MAX_TICKETS_PER_USER_PER_EVENT) {
    throw new BookingError(400, "Quantity must be one or two tickets");
  }
  return bookingTransaction(async tx => {
    const actor = await lockActor(tx, userId);
    const event = await lockEvent(tx, eventId);
    const now = await databaseNow(tx);
    authorize(canReserveEvent(actor, event, now));
    await expireDue(tx, eventId, now, 10, userId);
    const existing = await tx.reservation.findFirst({ where: { eventId, userId, status: "ACTIVE" }, include: { event: { select: bookedEvent } } });
    // It may come from a request whose reply got lost, so the refusal says what is held and until when. Nothing about it changes.
    if (existing) throw new BookingError(409, "You already have an active reservation for this event", undefined, { code: "RESERVATION_EXISTS", reservation: forCustomer(existing) });
    const userTotal = await tx.ticket.count({ where: { eventId, status: { in: occupied }, OR: [{ userId }, { reservation: { userId } }] } });
    if (userTotal + quantity > MAX_TICKETS_PER_USER_PER_EVENT) {
      throw new BookingError(409, `Maximum ${MAX_TICKETS_PER_USER_PER_EVENT} tickets per user per event. You have ${userTotal} reserved or sold.`);
    }
    const taken = await tx.ticket.count({ where: { eventId, status: { in: occupied } } });
    if (taken + quantity > event.capacity) throw new BookingError(409, "Not enough tickets available");
    // Nobody can buy after the start, so a hold never promises to last longer.
    const expiresAt = new Date(Math.min(now.getTime() + RESERVATION_EXPIRY_MINUTES * 60000, event.startsAt.getTime()));
    const reservation = await tx.reservation.create({ data: { eventId, userId, quantity, status: "ACTIVE", expiresAt } });
    await tx.ticket.createMany({ data: Array.from({ length: quantity }, () => ({ eventId, reservationId: reservation.id, status: "RESERVED" })) });
    await auditLog("RESERVATION_CREATED", "Reservation", reservation.id, userId, { quantity, expiresAt: expiresAt.toISOString() }, tx);
    return forCustomer(await tx.reservation.findUniqueOrThrow({ where: { id: reservation.id }, include: { event: { select: bookedEvent } } }));
  });
}

/**
 * Buys the tickets of a reservation. Repeating it after it succeeded returns the same tickets, as they are now, and saves nothing:
 * the reply to the first request may have been lost.
 */
export async function purchaseReservation(reservationId: string, userId: string) {
  const candidate = await prisma.reservation.findFirst({ where: { id: reservationId, userId }, select: { eventId: true } });
  if (!candidate) throw new BookingError(404, "Reservation not found or expired");
  const result = await bookingTransaction(async tx => {
    const actor = await lockActor(tx, userId);
    const event = await lockEvent(tx, candidate.eventId);
    const row = await lockReservation(tx, reservationId);
    const now = await databaseNow(tx);
    const ticketsOf = async () => (await tx.ticket.findMany({ where: { reservationId }, include: { event: { select: bookedEvent } }, orderBy: { id: "asc" } })).map(forCustomer);
    authorize(ownsReservation(actor, row));
    // Before the rules for buying: what was bought stays bought after the event has started.
    if (row.status === "CONVERTED") {
      const tickets = await ticketsOf();
      if (tickets.some((t) => t.status === "SOLD")) return { expired: false as const, tickets };
      throw new BookingError(409, "These tickets were refunded, so they are no longer valid");
    }
    if (row.status === "CANCELLED") throw new BookingError(409, "This reservation was cancelled");
    authorize(canPurchaseReservation(actor, row, event, now));
    if (row.status === "EXPIRED") return { expired: true as const };
    if (row.expiresAt <= now) {
      await expireLocked(tx, row);
      // Return an outcome so expiry and its audit commit. Reject HTTP purchase AFTER commit.
      return { expired: true as const };
    }
    const changed = await tx.ticket.updateMany({ where: { reservationId, eventId: row.eventId, status: "RESERVED", userId: null }, data: { status: "SOLD", userId, purchasedAt: now } });
    if (changed.count !== row.quantity) throw new BookingError(409, "Reservation tickets are inconsistent");
    await tx.reservation.update({ where: { id: reservationId }, data: { status: "CONVERTED" } });
    await tx.verificationCode.deleteMany({ where: { reservationId } });
    const tickets = await ticketsOf();
    await auditLog("PURCHASE", "Reservation", reservationId, userId, { ticketIds: tickets.map(t => t.id) }, tx);
    return { expired: false as const, tickets };
  });
  if (result.expired) throw new BookingError(409, "Reservation has expired");
  return result.tickets;
}

export async function expireReservation(id: string, eventId: string): Promise<boolean> {
  return bookingTransaction(async tx => {
    await lockEvent(tx, eventId);
    const row = await lockReservation(tx, id);
    if (!row || row.eventId !== eventId || row.status !== "ACTIVE") return false;
    if (row.expiresAt > await databaseNow(tx)) return false;
    await expireLocked(tx, row);
    return true;
  });
}

/** One step of the job. Returns how many holds expired, or null when somebody else is using the event at the moment. */
export async function expireDueOf(eventId: string, limit: number): Promise<number | null> {
  return bookingTransaction(async tx => {
    const [free] = await tx.$queryRaw<unknown[]>`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE SKIP LOCKED`;
    return free ? expireDue(tx, eventId, await databaseNow(tx), limit) : null;
  });
}

export async function changeEventCapacity(eventId: string, capacity: number, adminId: string) {
  if (!Number.isInteger(capacity) || capacity <= 0) throw new BookingError(400, "Capacity must be a positive integer");
  return bookingTransaction(async tx => {
    const actor = await lockActor(tx, adminId);
    const event = await lockEvent(tx, eventId);
    authorize(canChangeCapacity(actor, event));
    const [location] = await tx.$queryRaw<Array<{ maxCapacity: number }>>`SELECT "maxCapacity" FROM "Location" WHERE id = ${event.locationId} FOR SHARE`;
    const taken = await tx.ticket.count({ where: { eventId, status: { in: occupied } } });
    if (capacity < taken) throw new BookingError(409, `Cannot set capacity below current taken count (${taken})`);
    if (!location || capacity > location.maxCapacity) throw new BookingError(400, "Override capacity cannot exceed location maximum");
    await tx.event.update({ where: { id: eventId }, data: { capacity } });
    await auditLog("EVENT_CAPACITY_OVERRIDE", "Event", eventId, adminId, { from: event.capacity, to: capacity }, tx);
    return capacity;
  });
}

export async function refundTicket(ticketId: string, adminId: string) {
  const candidate = await prisma.ticket.findUnique({ where: { id: ticketId }, select: { eventId: true, reservationId: true } });
  if (!candidate) throw new BookingError(404, "Ticket not found");
  return bookingTransaction(async tx => {
    authorize(canRefundTicket(await lockActor(tx, adminId)));
    await lockEvent(tx, candidate.eventId);
    if (candidate.reservationId) await lockReservation(tx, candidate.reservationId);
    const ticket = await tx.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw new BookingError(404, "Ticket not found");
    if (ticket.status !== "SOLD") throw new BookingError(409, "Only SOLD tickets can be refunded");
    await tx.ticket.update({ where: { id: ticketId }, data: { status: "REFUNDED", refundedAt: await databaseNow(tx), refundReason: "ADMIN_REFUND" } });
    await auditLog("TICKET_REFUNDED", "Ticket", ticketId, adminId, { eventId: ticket.eventId }, tx);
  });
}

/**
 * Ends an event for good. The event, its bookings and its comments all stay; holds are released, sold
 * tickets get a simulated refund, and the venue becomes free. The event lock decides races: a purchase
 * that came first is refunded here, and one that comes later finds the event cancelled.
 */
export async function cancelEvent(eventId: string, actorId: string, reason: string) {
  return bookingTransaction(async tx => {
    const actor = await lockActor(tx, actorId);
    const event = await lockEvent(tx, eventId);
    const now = await databaseNow(tx);
    authorize(canCancelEvent(actor, event, now));
    return cancelLocked(tx, [eventId], actorId, reason, now);
  });
}

/** Cancels events that are already locked. Every reservation is locked before any ticket changes, in id order. */
export async function cancelLocked(tx: Prisma.TransactionClient, eventIds: string[], actorId: string, reason: string, now: Date) {
  const total = { reservationsReleased: 0, ticketsReleased: 0, ticketsRefunded: 0 };
  const held = await tx.$queryRaw<Array<Hold & { eventId: string }>>`
    SELECT id, "userId", "expiresAt", "eventId" FROM "Reservation" WHERE "eventId" = ANY(${eventIds}) AND status = 'ACTIVE' ORDER BY id FOR UPDATE`;
  for (const eventId of [...eventIds].sort()) {
    const released = await releaseLocked(tx, held.filter((r) => r.eventId === eventId), now, "EVENT_CANCELLED");
    const refunded = await tx.ticket.updateMany({ where: { eventId, status: "SOLD" }, data: { status: "REFUNDED", refundedAt: now, refundReason: "EVENT_CANCELLED" } });
    await tx.event.update({ where: { id: eventId }, data: { status: "CANCELLED", cancelledAt: now, cancelledById: actorId, cancellationReason: reason } });
    const result = { reservationsReleased: released.reservations, ticketsReleased: released.tickets, ticketsRefunded: refunded.count };
    await auditLog("EVENT_CANCELLED", "Event", eventId, actorId, { reason, ...result }, tx);
    total.reservationsReleased += result.reservationsReleased; total.ticketsReleased += result.ticketsReleased; total.ticketsRefunded += result.ticketsRefunded;
  }
  return total;
}

type Hold = { id: string; userId: string; expiresAt: Date };

/**
 * Ends everything a deactivated customer was holding, so that others can buy it. Bought tickets stay.
 * The caller has locked the account, so it can't get new holds, and the events of these holds.
 */
export async function releaseHoldsOf(tx: Prisma.TransactionClient, userId: string, now: Date) {
  const held = await tx.$queryRaw<Hold[]>`
    SELECT id, "userId", "expiresAt" FROM "Reservation" WHERE "userId" = ${userId} AND status = 'ACTIVE' ORDER BY id FOR UPDATE`;
  return releaseLocked(tx, held, now, "ACCOUNT_DEACTIVATED");
}

/** Ends holds that are already locked, together with their event. Their tickets can be sold again. */
async function releaseLocked(tx: Prisma.TransactionClient, held: Hold[], now: Date, cancellationReason: "EVENT_CANCELLED" | "ACCOUNT_DEACTIVATED") {
  // A hold whose time ran out has expired; the job just hadn't come round yet.
  for (const row of held.filter((r) => r.expiresAt <= now)) await expireLocked(tx, row);
  const ids = held.filter((r) => r.expiresAt > now).map((r) => r.id);
  const tickets = await tx.ticket.updateMany({ where: { reservationId: { in: ids }, status: "RESERVED" }, data: { status: "CANCELLED" } });
  const reservations = await tx.reservation.updateMany({ where: { id: { in: ids } }, data: { status: "CANCELLED", cancellationReason } });
  await tx.verificationCode.deleteMany({ where: { reservationId: { in: ids } } });
  return { reservations: reservations.count, tickets: tickets.count };
}
