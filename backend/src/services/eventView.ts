import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { canViewEvent, isPublic, type Actor } from "../lib/policy.js";
import { withDisplayImage } from "../lib/storage.js";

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

type Counts = { reserved: number; sold: number; refunded: number };

async function countTickets(tx: Prisma.TransactionClient, eventIds: string[]): Promise<(id: string) => Counts> {
  const rows = await tx.ticket.groupBy({ by: ["eventId", "status"], where: { eventId: { in: eventIds } }, _count: true });
  const count = (id: string, status: string) => rows.find((r) => r.eventId === id && r.status === status)?._count ?? 0;
  return (id) => ({ reserved: count(id, "RESERVED"), sold: count(id, "SOLD"), refunded: count(id, "REFUNDED") });
}

/** Replaces the restrictions with the one thing the customer needs to know about them. */
export function forCustomer<T extends { event: { hiddenAt: Date | null; accountRestrictedAt: Date | null } }>(booking: T) {
  const { hiddenAt, accountRestrictedAt, ...event } = booking.event;
  return { ...booking, event: { ...event, unavailable: !isPublic({ hiddenAt, accountRestrictedAt }) } };
}

type Row = { id: string; capacity: number; status: string; startsAt: Date; imageUrl: string | null; hiddenAt: Date | null; accountRestrictedAt: Date | null };

function present<T extends Row>({ hiddenAt, accountRestrictedAt, ...event }: T, { reserved, sold }: Counts) {
  const taken = reserved + sold;
  const visible = isPublic({ hiddenAt, accountRestrictedAt });
  return withDisplayImage({
    ...event, taken, available: event.capacity - taken, isPublic: visible, bookingOpen: visible && event.status === "APPROVED" && event.startsAt > new Date(),
  });
}

export async function publicEvents(tx: Prisma.TransactionClient, where: Prisma.EventWhereInput) {
  const list = await tx.event.findMany({
    where: { ...where, hiddenAt: null, accountRestrictedAt: null }, select: { ...publicFields, ...restrictions }, orderBy: { startsAt: "asc" },
  });
  const counts = await countTickets(tx, list.map((e) => e.id));
  return list.map((e) => present(e, counts(e.id)));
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
export async function artistEvents(tx: Prisma.TransactionClient, artistId: string) {
  const list = await tx.event.findMany({
    where: { artistId }, select: { ...publicFields, ...restrictions, hiddenReason: true, cancellationReason: true, cancelledById: true }, orderBy: { startsAt: "desc" },
  });
  const counts = await countTickets(tx, list.map((e) => e.id));
  return list.map(({ cancelledById, ...e }) =>
    ({ ...present(e, counts(e.id)), hiddenAt: e.hiddenAt, tickets: counts(e.id), cancelledByAdmin: cancelledById !== null && cancelledById !== artistId }));
}

export async function adminEvents(tx: Prisma.TransactionClient) {
  const person = { select: { id: true, name: true } };
  const list = await tx.event.findMany({
    select: { ...publicFields, ...restrictions, artist: { select: { id: true, name: true, email: true } }, cancellationReason: true, cancelledBy: person, hiddenReason: true, hiddenBy: person },
    orderBy: [{ startsAt: "asc" }, { createdAt: "desc" }],
  });
  const counts = await countTickets(tx, list.map((e) => e.id));
  return list.map((e) => ({ ...present(e, counts(e.id)), hiddenAt: e.hiddenAt, accountRestrictedAt: e.accountRestrictedAt, tickets: counts(e.id) }));
}
