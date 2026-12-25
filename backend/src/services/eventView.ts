import type { Prisma } from "@prisma/client";
import { withEventImageDisplayUrl } from "../lib/storage.js";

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

/** What a ticket or reservation needs to show, even when the event itself is no longer public. */
export const bookedEvent = {
  id: true, date: true, title: true, status: true, startsAt: true, endsAt: true, cancelledAt: true, cancellationReason: true,
  location: { select: { id: true, name: true } }, timeSlot: names.timeSlot,
} satisfies Prisma.EventSelect;

type Counts = { reserved: number; sold: number; refunded: number };

async function countTickets(tx: Prisma.TransactionClient, eventIds: string[]): Promise<(id: string) => Counts> {
  const rows = await tx.ticket.groupBy({ by: ["eventId", "status"], where: { eventId: { in: eventIds } }, _count: true });
  const count = (id: string, status: string) => rows.find((r) => r.eventId === id && r.status === status)?._count ?? 0;
  return (id) => ({ reserved: count(id, "RESERVED"), sold: count(id, "SOLD"), refunded: count(id, "REFUNDED") });
}

type Row = { id: string; capacity: number; status: string; startsAt: Date; imageUrl: string | null };

function present<T extends Row>(event: T, { reserved, sold }: Counts) {
  const taken = reserved + sold;
  return withEventImageDisplayUrl({ ...event, taken, available: event.capacity - taken, bookingOpen: event.status === "APPROVED" && event.startsAt > new Date() });
}

export async function publicEvents(tx: Prisma.TransactionClient, where: Prisma.EventWhereInput) {
  const list = await tx.event.findMany({ where, select: publicFields, orderBy: { startsAt: "asc" } });
  const counts = await countTickets(tx, list.map((e) => e.id));
  return list.map((e) => present(e, counts(e.id)));
}

export async function publicEvent(tx: Prisma.TransactionClient, id: string) {
  const event = await tx.event.findUnique({ where: { id }, select: publicFields });
  return event && present(event, (await countTickets(tx, [id]))(id));
}

/** The artist's own events in every state, with totals but nothing about who bought tickets. */
export async function artistEvents(tx: Prisma.TransactionClient, artistId: string) {
  const list = await tx.event.findMany({
    where: { artistId }, select: { ...publicFields, cancellationReason: true, cancelledById: true }, orderBy: { startsAt: "desc" },
  });
  const counts = await countTickets(tx, list.map((e) => e.id));
  return list.map(({ cancelledById, ...e }) =>
    ({ ...present(e, counts(e.id)), tickets: counts(e.id), cancelledByAdmin: cancelledById !== null && cancelledById !== artistId }));
}

export async function adminEvents(tx: Prisma.TransactionClient) {
  const list = await tx.event.findMany({
    select: { ...publicFields, artist: { select: { id: true, name: true, email: true } }, cancellationReason: true, cancelledBy: { select: { id: true, name: true } } },
    orderBy: [{ startsAt: "asc" }, { createdAt: "desc" }],
  });
  const counts = await countTickets(tx, list.map((e) => e.id));
  return list.map((e) => ({ ...present(e, counts(e.id)), tickets: counts(e.id) }));
}
