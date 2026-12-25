import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { beyond, toPage, type Paging } from "../lib/paging.js";
import { canViewEvent, isPublic, type Actor } from "../lib/policy.js";
import { withDisplayImage } from "../lib/storage.js";
import { COUNTED, ticketCounts, type TicketCounts } from "../lib/ticketCounts.js";

/*
 * What each reader sees of an event. Every query names its columns, so that a new one, such as a
 * reason meant for administrators, stays private until it is added here.
 */
const names = {
  artist: { select: { id: true, name: true } },
  location: { select: { id: true, name: true, maxCapacity: true } },
  timeSlot: { select: { id: true, name: true, startTime: true, endTime: true } },
} satisfies Prisma.EventSelect;

const publicFields = {
  id: true, date: true, capacity: true, status: true, title: true, description: true, imageUrl: true, createdAt: true,
  startsAt: true, endsAt: true, cancelledAt: true, ...names,
} satisfies Prisma.EventSelect;

/** Needed to decide who may see an event. `present` takes them out again. */
const restrictions = { hiddenAt: true, accountRestrictedAt: true } satisfies Prisma.EventSelect;

/** What a ticket or reservation needs to show, even when the event itself is no longer public. */
export const bookedEvent = {
  id: true, date: true, title: true, status: true, startsAt: true, endsAt: true, cancelledAt: true, cancellationReason: true,
  location: { select: { id: true, name: true } }, timeSlot: names.timeSlot, ...restrictions,
} satisfies Prisma.EventSelect;

async function countTickets(tx: Prisma.TransactionClient, eventIds: string[]) {
  const groups = await tx.ticket.groupBy({ by: ["eventId", "status"], where: { eventId: { in: eventIds }, status: { in: COUNTED } }, _count: true });
  // Holds whose time ran out are free again, also before the job has come round to them.
  const overdue = await tx.reservation.groupBy({ by: ["eventId"], where: { eventId: { in: eventIds }, status: "ACTIVE", expiresAt: { lte: new Date() } }, _sum: { quantity: true } });
  const counts = ticketCounts(groups);
  const free = new Map(overdue.map((o) => [o.eventId, o._sum.quantity ?? 0]));
  return (id: string): TicketCounts => ({ ...counts(id), reserved: Math.max(0, counts(id).reserved - (free.get(id) ?? 0)) });
}

/** Replaces the restrictions with the one thing the customer needs to know about them. */
export function forCustomer<T extends { event: { hiddenAt: Date | null; accountRestrictedAt: Date | null } }>(booking: T) {
  const { hiddenAt, accountRestrictedAt, ...event } = booking.event;
  return { ...booking, event: { ...event, unavailable: !isPublic({ hiddenAt, accountRestrictedAt }) } };
}

type Row = { id: string; capacity: number; status: string; startsAt: Date; imageUrl: string | null; hiddenAt: Date | null; accountRestrictedAt: Date | null };

function present<T extends Row>({ hiddenAt, accountRestrictedAt, ...event }: T, { reserved, sold }: TicketCounts) {
  const taken = reserved + sold;
  const visible = isPublic({ hiddenAt, accountRestrictedAt });
  return withDisplayImage({
    ...event, taken, available: event.capacity - taken, isPublic: visible, bookingOpen: visible && event.status === "APPROVED" && event.startsAt > new Date(),
  });
}

/** Upcoming events have not started yet, which is also how long they can be booked. The rest are past, latest first. */
export type When = "upcoming" | "past" | "all";
function inTime(when: When) {
  const now = new Date();
  if (when === "all") return { order: "asc" as const, where: {} };
  return when === "upcoming" ? { order: "asc" as const, where: { startsAt: { gt: now } } } : { order: "desc" as const, where: { startsAt: { lte: now } } };
}

/** One page of the events that everyone may see. Tickets are counted only for the events on it. */
export async function publicEvents(tx: Prisma.TransactionClient, when: When, where: Prisma.EventWhereInput, { limit, cursor }: Paging, of?: string) {
  const time = inTime(when);
  const list = await tx.event.findMany({
    where: beyond({ ...where, ...time.where, hiddenAt: null, accountRestrictedAt: null }, "startsAt", time.order, cursor),
    select: { ...publicFields, ...restrictions }, orderBy: [{ startsAt: time.order }, { id: time.order }], take: limit + 1,
  });
  const counts = await countTickets(tx, list.slice(0, limit).map((e) => e.id));
  return toPage(list, limit, (e) => e.startsAt, (e) => present(e, counts(e.id)), of);
}

/** One event, or null if it doesn't exist or this person may not see it. Its artist also learns why it is hidden. */
export async function eventFor(tx: Prisma.TransactionClient, viewer: Actor | null, id: string) {
  const event = await tx.event.findUnique({ where: { id }, select: { ...publicFields, ...restrictions, artistId: true, hiddenReason: true } });
  if (!event || canViewEvent(viewer, event)) return null;
  const { artistId: _, hiddenReason, ...shown } = event;
  return { ...present(shown, (await countTickets(tx, [id]))(id)), ...(isPublic(event) ? {} : { hiddenReason }) };
}

/** Whether this person may see the event at all. For its image and comments. */
export async function mayView(viewer: Actor | null, id: string): Promise<boolean> {
  const event = await prisma.event.findUnique({ where: { id }, select: { artistId: true, status: true, startsAt: true, ...restrictions } });
  return !!event && !canViewEvent(viewer, event);
}

/** The artist's own events in every state, with totals but nothing about who bought tickets. */
export async function artistEvents(tx: Prisma.TransactionClient, artistId: string, { limit, cursor }: Paging) {
  const list = await tx.event.findMany({
    where: beyond({ artistId }, "startsAt", "desc", cursor),
    select: { ...publicFields, ...restrictions, hiddenReason: true, cancellationReason: true, cancelledById: true }, orderBy: [{ startsAt: "desc" }, { id: "desc" }], take: limit + 1,
  });
  const counts = await countTickets(tx, list.slice(0, limit).map((e) => e.id));
  return toPage(list, limit, (e) => e.startsAt, ({ cancelledById, ...e }) =>
    ({ ...present(e, counts(e.id)), hiddenAt: e.hiddenAt, tickets: counts(e.id), cancelledByAdmin: cancelledById !== null && cancelledById !== artistId }));
}

export async function adminEvents(tx: Prisma.TransactionClient, when: When, where: Prisma.EventWhereInput, { limit, cursor }: Paging, of?: string) {
  const time = inTime(when);
  const person = { select: { id: true, name: true } };
  const list = await tx.event.findMany({
    where: beyond({ ...where, ...time.where }, "startsAt", time.order, cursor),
    select: { ...publicFields, ...restrictions, artist: { select: { id: true, name: true, email: true } }, cancellationReason: true, cancelledBy: person, hiddenReason: true, hiddenBy: person },
    orderBy: [{ startsAt: time.order }, { id: time.order }], take: limit + 1,
  });
  const counts = await countTickets(tx, list.slice(0, limit).map((e) => e.id));
  return toPage(list, limit, (e) => e.startsAt, (e) => ({ ...present(e, counts(e.id)), hiddenAt: e.hiddenAt, accountRestrictedAt: e.accountRestrictedAt, tickets: counts(e.id) }), of);
}
