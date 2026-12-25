import type { Prisma } from "@prisma/client";
import { config } from "../config/env.js";
import { EVENT_IMAGES } from "../constants/eventImages.js";
import { auditLog, difference } from "../lib/audit.js";
import { bookingTransaction, databaseNow, lockEvent } from "../lib/bookingTransaction.js";
import { eventTimes } from "../lib/eventTime.js";
import { lockActor, lockActorExclusively } from "../lib/locks.js";
import { authorize, canEditEvent, canPublishEvent } from "../lib/policy.js";
import { RequestError } from "../lib/requestError.js";
import { eventFor } from "./eventView.js";

const { limits } = config;
const DAY = 86_400_000;

export type NewEvent = {
  locationId: string; timeSlotId: string; date: string; capacity: number; title?: string; description?: string; imageUrl?: string;
};

function checkedImage(url: string | undefined): string {
  const image = url?.trim() ?? "";
  if (!(EVENT_IMAGES as readonly string[]).includes(image)) throw new RequestError(400, "Invalid image selection");
  return image;
}

/** Prisma has no error code for exclusion constraints, only PostgreSQL's message. */
const broke = (error: unknown, constraint: string) => error instanceof Error && error.message.includes(constraint);

export async function publishEvent(artistId: string, input: NewEvent) {
  const { locationId, timeSlotId, date, capacity } = input;
  const imageUrl = checkedImage(input.imageUrl);
  return bookingTransaction(async (tx) => {
    // One artist's posts wait for each other, so two at once can't both pass the checks below.
    const actor = await lockActorExclusively(tx, artistId);
    authorize(canPublishEvent(actor));
    // Posts for one venue take turns: the overlap rule would otherwise let two of them deadlock.
    // These locks also keep the venue and slot as they are until the event is saved.
    const [location] = await tx.$queryRaw<Array<{ maxCapacity: number; isActive: boolean }>>`
      SELECT "maxCapacity", "isActive" FROM "Location" WHERE id = ${locationId} FOR NO KEY UPDATE`;
    if (!location?.isActive) throw new RequestError(400, "Location not found or inactive");
    if (capacity > location.maxCapacity) throw new RequestError(400, "Event capacity exceeds location maximum");
    const [slot] = await tx.$queryRaw<Array<{ startTime: string; endTime: string; isActive: boolean }>>`
      SELECT "startTime", "endTime", "isActive" FROM "TimeSlot" WHERE id = ${timeSlotId} FOR SHARE`;
    if (!slot?.isActive) throw new RequestError(400, "Time slot not found or inactive");
    const { startsAt, endsAt } = eventTimes(date, slot.startTime, slot.endTime);
    const now = await databaseNow(tx);
    if (startsAt <= now) throw new RequestError(400, "Event must be in the future. Select a date and time slot from the current time onward.");
    if (startsAt.getTime() > now.getTime() + limits.daysAhead * DAY) throw new RequestError(400, `Events can be at most ${limits.daysAhead} days ahead`);
    await enforceLimits(tx, artistId, locationId, now);
    const event = await tx.event.create({
      data: { artistId, locationId, timeSlotId, date, startsAt, endsAt, capacity, title: input.title || null, description: input.description || null, imageUrl, status: "APPROVED" },
      select: { id: true },
    });
    await auditLog("EVENT_CREATED", "Event", event.id, artistId, { locationId, timeSlotId, date, capacity }, tx);
    return eventFor(tx, actor, event.id);
  }).catch((error) => {
    // The database rules decide, so that nothing can slip in between a check and the save.
    if (broke(error, "Event_artist_free")) throw new RequestError(409, "You already have an event at that time.");
    if (broke(error, "Event_venue_free")) throw new RequestError(409, "This location is already taken at that time. Choose another date or time slot.");
    throw error;
  });
}

/**
 * Keeps one artist from filling every venue. The artist's account is locked, so posts at the same moment
 * are counted one after the other. Nothing is ever deleted, so cancelling does not reset the daily count.
 */
async function enforceLimits(tx: Prisma.TransactionClient, artistId: string, locationId: string, now: Date): Promise<void> {
  const recent = await tx.event.findMany({
    where: { artistId, createdAt: { gt: new Date(now.getTime() - DAY) } }, select: { createdAt: true }, orderBy: { createdAt: "desc" }, take: limits.newEventsPerDay,
  });
  if (recent.length === limits.newEventsPerDay) {
    const retryAfter = Math.max(1, Math.ceil((recent[recent.length - 1].createdAt.getTime() + DAY - now.getTime()) / 1000));
    throw new RequestError(429, `You can post at most ${limits.newEventsPerDay} events in 24 hours. Please try again later.`, retryAfter);
  }
  const upcoming = await tx.event.findMany({ where: { artistId, status: "APPROVED", endsAt: { gt: now } }, select: { locationId: true } });
  if (upcoming.length >= limits.upcomingEvents) throw new RequestError(409, `You can have at most ${limits.upcomingEvents} upcoming events`);
  if (upcoming.filter((e) => e.locationId === locationId).length >= limits.upcomingEventsPerVenue) {
    throw new RequestError(409, `You can have at most ${limits.upcomingEventsPerVenue} upcoming events at one venue`);
  }
}

/** Changes the text or image. Anything left out stays as it is. */
export async function editEvent(eventId: string, artistId: string, changes: { title?: string; description?: string; imageUrl?: string }) {
  const data = {
    ...(changes.title !== undefined && { title: changes.title || null }),
    ...(changes.description !== undefined && { description: changes.description || null }),
    ...(changes.imageUrl !== undefined && { imageUrl: checkedImage(changes.imageUrl) }),
  };
  return bookingTransaction(async (tx) => {
    const actor = await lockActor(tx, artistId);
    authorize(canEditEvent(actor, await lockEvent(tx, eventId), await databaseNow(tx)));
    const before = await tx.event.findUniqueOrThrow({ where: { id: eventId }, select: { title: true, description: true, imageUrl: true } });
    const changed = difference(before, data);
    if (Object.keys(changed).length) {
      await tx.event.update({ where: { id: eventId }, data });
      await auditLog("EVENT_EDITED", "Event", eventId, artistId, changed, tx);
    }
    return eventFor(tx, actor, eventId);
  });
}
