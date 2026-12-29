import type { Prisma } from "@prisma/client";
import { config } from "../config/env.js";
import { EVENT_IMAGES } from "../constants/eventImages.js";
import { auditLog, difference } from "../lib/audit.js";
import { bookingTransaction, databaseNow, lockEvent } from "../lib/bookingTransaction.js";
import { eventTimes } from "../lib/eventTime.js";
import { prisma } from "../lib/prisma.js";
import { lockActor, lockActorExclusively } from "../lib/locks.js";
import { authorize, canEditEvent, canPublishEvent } from "../lib/policy.js";
import { RequestError } from "../lib/requestError.js";
import { PHOTOS } from "../lib/storage.js";
import { eventFor } from "./eventView.js";
import { attachImage } from "./photoService.js";

const { limits } = config;
const DAY = 86_400_000;

export type NewEvent = {
  locationId: string; timeSlotId: string; date: string; capacity: number; title?: string; description?: string; imageUrl?: string;
};

function checkedImage(url: string | undefined): string {
  const image = url?.trim() ?? "";
  if (!image.startsWith(PHOTOS) && !(EVENT_IMAGES as readonly string[]).includes(image)) throw refused("imageUrl", 400, "Invalid image selection");
  return image;
}

/** A refusal that a form can show next to the field it is about. */
const refused = (field: keyof NewEvent, status: number, message: string) => new RequestError(status, message, undefined, { field });

const photoGone = () => refused("imageUrl", 400, "This photo is no longer available. Please upload it again.");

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
    if (!location?.isActive) throw refused("locationId", 400, "Location not found or inactive");
    if (capacity > location.maxCapacity) throw refused("capacity", 400, "Event capacity exceeds location maximum");
    const [slot] = await tx.$queryRaw<Array<{ startTime: string; endTime: string; isActive: boolean }>>`
      SELECT "startTime", "endTime", "isActive" FROM "TimeSlot" WHERE id = ${timeSlotId} FOR SHARE`;
    if (!slot?.isActive) throw refused("timeSlotId", 400, "Time slot not found or inactive");
    const { startsAt, endsAt } = eventTimes(date, slot.startTime, slot.endTime);
    const now = await databaseNow(tx);
    if (startsAt <= now) throw refused("timeSlotId", 400, "Event must be in the future. Select a date and time slot from the current time onward.");
    if (startsAt.getTime() > now.getTime() + limits.daysAhead * DAY) throw refused("date", 400, `Events can be at most ${limits.daysAhead} days ahead`);
    await enforceLimits(tx, artistId, locationId, now);
    const event = await tx.event.create({
      data: { artistId, locationId, timeSlotId, date, startsAt, endsAt, capacity, title: input.title || null, description: input.description || null, imageUrl, status: "APPROVED" },
      select: { id: true },
    });
    if (!await attachImage(tx, event.id, artistId, imageUrl)) throw photoGone();
    await auditLog("EVENT_CREATED", "Event", event.id, artistId, { locationId, timeSlotId, date, capacity }, tx);
    return eventFor(tx, actor, event.id);
  }).catch((error) => {
    // The database rules decide, so that nothing can slip in between a check and the save.
    if (broke(error, "Event_artist_free")) throw refused("timeSlotId", 409, "You already have an event at that time.");
    if (broke(error, "Event_venue_free")) throw refused("timeSlotId", 409, "This location is already taken at that time. Choose another date or time slot.");
    throw error;
  });
}

/**
 * The time slots for a new event at this venue on this date, and why some can't be used. Only advice for the form: publishing
 * checks everything again. It tells that the venue is taken, but not by what, because that event may be hidden.
 */
export async function slotsFor(artistId: string, locationId: string, date: string) {
  const location = await prisma.location.findUnique({ where: { id: locationId }, select: { isActive: true } });
  if (!location?.isActive) throw refused("locationId", 400, "Location not found or inactive");
  const now = await databaseNow(prisma);
  const slots = (await prisma.timeSlot.findMany({ where: { isActive: true }, select: { id: true, name: true, startTime: true, endTime: true }, orderBy: [{ startTime: "asc" }, { id: "asc" }] })).map((slot) => {
    try {
      return { slot, times: eventTimes(date, slot.startTime, slot.endTime) };
    } catch (error) {
      if (error instanceof RequestError) return { slot, times: null };
      throw error;
    }
  });
  const all = slots.flatMap(({ times }) => (times ? [times] : []));
  const taken = all.length ? await prisma.event.findMany({
    where: {
      status: "APPROVED", OR: [{ locationId }, { artistId }],
      startsAt: { lt: new Date(Math.max(...all.map((t) => t.endsAt.getTime()))) }, endsAt: { gt: new Date(Math.min(...all.map((t) => t.startsAt.getTime()))) },
    },
    select: { artistId: true, startsAt: true, endsAt: true },
  }) : [];
  return slots.map(({ slot, times }) => {
    const reason = (() => {
      if (!times) return "The clocks change that night";
      if (times.startsAt <= now) return "This time has passed";
      if (times.startsAt.getTime() > now.getTime() + limits.daysAhead * DAY) return `More than ${limits.daysAhead} days ahead`;
      const overlapping = taken.filter((e) => e.startsAt < times.endsAt && e.endsAt > times.startsAt);
      if (overlapping.some((e) => e.artistId === artistId)) return "You have an event at this time";
      return overlapping.length ? "The venue is taken" : null;
    })();
    return { ...slot, available: reason === null, reason };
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
      if (changed.imageUrl && !await attachImage(tx, eventId, artistId, data.imageUrl!)) throw photoGone();
      await tx.event.update({ where: { id: eventId }, data });
      await auditLog("EVENT_EDITED", "Event", eventId, artistId, changed, tx);
    }
    return eventFor(tx, actor, eventId);
  });
}
