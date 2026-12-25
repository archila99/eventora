import type { Prisma } from "@prisma/client";
import { EVENT_IMAGES } from "../constants/eventImages.js";
import { auditLog } from "../lib/audit.js";
import { bookingTransaction } from "../lib/bookingTransaction.js";
import { lockActorExclusively } from "../lib/locks.js";
import { authorize, canPublishEvent } from "../lib/policy.js";
import { RequestError } from "../lib/requestError.js";

export type NewEvent = {
  locationId: string; timeSlotId: string; date: string; capacity: number; title?: string; description?: string; imageUrl?: string;
};

const withNames = {
  artist: { select: { id: true, name: true } },
  location: { select: { id: true, name: true } },
  timeSlot: { select: { id: true, name: true, startTime: true, endTime: true } },
} satisfies Prisma.EventInclude;

/** Check that (date + timeSlot start) is in the future from now. */
function isDateAndSlotInFuture(date: string, startTime: string): boolean {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = startTime.split(":").map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0) > new Date();
}

export async function publishEvent(artistId: string, input: NewEvent) {
  const { locationId, timeSlotId, date, capacity } = input;
  const imageUrl = input.imageUrl?.trim() ?? "";
  if (!(EVENT_IMAGES as readonly string[]).includes(imageUrl)) throw new RequestError(400, "Invalid image selection");
  return bookingTransaction(async (tx) => {
    // One artist's posts wait for each other, so two at once can't both pass the checks below.
    authorize(canPublishEvent(await lockActorExclusively(tx, artistId)));
    // SHARE keeps the venue and slot as they are until the event is saved.
    const [location] = await tx.$queryRaw<Array<{ maxCapacity: number; isActive: boolean }>>`
      SELECT "maxCapacity", "isActive" FROM "Location" WHERE id = ${locationId} FOR SHARE`;
    if (!location?.isActive) throw new RequestError(400, "Location not found or inactive");
    if (capacity > location.maxCapacity) throw new RequestError(400, "Event capacity exceeds location maximum");
    const [slot] = await tx.$queryRaw<Array<{ startTime: string; isActive: boolean }>>`
      SELECT "startTime", "isActive" FROM "TimeSlot" WHERE id = ${timeSlotId} FOR SHARE`;
    if (!slot?.isActive) throw new RequestError(400, "Time slot not found or inactive");
    if (!isDateAndSlotInFuture(date, slot.startTime)) {
      throw new RequestError(400, "Event must be in the future. Select a date and time slot from the current time onward.");
    }
    if (await tx.event.findFirst({ where: { artistId, date, timeSlotId, status: "APPROVED" }, select: { id: true } })) {
      throw new RequestError(409, "You already have an event in this time slot.");
    }
    const event = await tx.event.create({
      data: { artistId, locationId, timeSlotId, date, capacity, title: input.title || null, description: input.description || null, imageUrl, status: "APPROVED" },
      include: withNames,
    });
    await auditLog("EVENT_CREATED", "Event", event.id, artistId, { locationId, timeSlotId, date, capacity }, tx);
    return event;
  }).catch((error) => {
    // Another artist took the place first. The database rule decides, so no check beforehand is needed.
    if ((error as { code?: string }).code === "P2002") {
      throw new RequestError(409, "This location and time slot is already taken for this date. Choose another date or time slot.");
    }
    throw error;
  });
}
