import { EVENT_IMAGES } from "../constants/eventImages.js";
import { auditLog, difference } from "../lib/audit.js";
import { bookingTransaction, databaseNow, lockEvent } from "../lib/bookingTransaction.js";
import { eventTimes } from "../lib/eventTime.js";
import { lockActor, lockActorExclusively } from "../lib/locks.js";
import { authorize, canEditEvent, canPublishEvent } from "../lib/policy.js";
import { RequestError } from "../lib/requestError.js";
import { eventFor } from "./eventView.js";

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
    if (startsAt <= await databaseNow(tx)) {
      throw new RequestError(400, "Event must be in the future. Select a date and time slot from the current time onward.");
    }
    if (await tx.event.findFirst({ where: { artistId, status: "APPROVED", startsAt: { lt: endsAt }, endsAt: { gt: startsAt } }, select: { id: true } })) {
      throw new RequestError(409, "You already have an event at that time.");
    }
    const event = await tx.event.create({
      data: { artistId, locationId, timeSlotId, date, startsAt, endsAt, capacity, title: input.title || null, description: input.description || null, imageUrl, status: "APPROVED" },
      select: { id: true },
    });
    await auditLog("EVENT_CREATED", "Event", event.id, artistId, { locationId, timeSlotId, date, capacity }, tx);
    return eventFor(tx, actor, event.id);
  }).catch((error) => {
    // Another artist took the place first. The database rule decides, so no check beforehand is needed.
    if (broke(error, "Event_venue_free")) throw new RequestError(409, "This location is already taken at that time. Choose another date or time slot.");
    throw error;
  });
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
