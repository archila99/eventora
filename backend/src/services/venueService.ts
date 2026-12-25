import type { Prisma } from "@prisma/client";
import { auditLog, difference } from "../lib/audit.js";
import { bookingTransaction, databaseNow } from "../lib/bookingTransaction.js";
import { lockActor } from "../lib/locks.js";
import { authorize, canManageVenues } from "../lib/policy.js";
import { RequestError } from "../lib/requestError.js";

export type LocationInput = { name: string; maxCapacity: number };
export type TimeSlotInput = { name: string; startTime: string; endTime: string };
type Changes<T> = Partial<T> & { isActive?: boolean };

const sameTimes = () => new RequestError(400, "A time slot must start and end at different times");

/** Runs one administrator change to a venue or time slot. */
const asAdmin = <T>(adminId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) => bookingTransaction(async (tx) => {
  authorize(canManageVenues(await lockActor(tx, adminId)));
  return work(tx);
});

export const createLocation = (adminId: string, data: LocationInput) => asAdmin(adminId, async (tx) => {
  const location = await tx.location.create({ data });
  await auditLog("LOCATION_CREATED", "Location", location.id, adminId, data, tx);
  return location;
});

export const updateLocation = (adminId: string, id: string, changes: Changes<LocationInput>) => asAdmin(adminId, async (tx) => {
  // NO KEY UPDATE waits for events being published here, which hold a share lock.
  await tx.$queryRaw`SELECT id FROM "Location" WHERE id = ${id} FOR NO KEY UPDATE`;
  const before = await tx.location.findUnique({ where: { id } });
  if (!before) throw new RequestError(404, "Location not found");
  const changed = difference(before, changes);
  if (!Object.keys(changed).length) return before;
  // Tickets and past events show this name. Renaming would send people somewhere else.
  if (changed.name && await tx.event.count({ where: { locationId: id } })) {
    throw new RequestError(409, "Events already use this location, so its name can't change. Add a new location instead.");
  }
  if (changed.maxCapacity) {
    const { _max } = await tx.event.aggregate({ where: { locationId: id, status: "APPROVED", endsAt: { gt: await databaseNow(tx) } }, _max: { capacity: true } });
    if (_max.capacity && _max.capacity > changes.maxCapacity!) throw new RequestError(409, `An upcoming event here offers ${_max.capacity} tickets, so the maximum can't be lower`);
  }
  const location = await tx.location.update({ where: { id }, data: changes });
  await auditLog(changes.isActive === false ? "LOCATION_DEACTIVATED" : "LOCATION_UPDATED", "Location", id, adminId, changed, tx);
  return location;
});

export const createTimeSlot = (adminId: string, data: TimeSlotInput) => asAdmin(adminId, async (tx) => {
  if (data.startTime === data.endTime) throw sameTimes();
  const slot = await tx.timeSlot.create({ data });
  await auditLog("TIME_SLOT_CREATED", "TimeSlot", slot.id, adminId, data, tx);
  return slot;
});

export const updateTimeSlot = (adminId: string, id: string, changes: Changes<TimeSlotInput>) => asAdmin(adminId, async (tx) => {
  await tx.$queryRaw`SELECT id FROM "TimeSlot" WHERE id = ${id} FOR NO KEY UPDATE`;
  const before = await tx.timeSlot.findUnique({ where: { id } });
  if (!before) throw new RequestError(404, "Time slot not found");
  const changed = difference(before, changes);
  if (!Object.keys(changed).length) return before;
  // Every event shows the name and times of its slot, so changing them would rewrite tickets and history.
  if ((changed.name || changed.startTime || changed.endTime) && await tx.event.count({ where: { timeSlotId: id } })) {
    throw new RequestError(409, "Events already use this time slot, so it can't change. Add a new one and deactivate this one.");
  }
  if ((changes.startTime ?? before.startTime) === (changes.endTime ?? before.endTime)) throw sameTimes();
  const slot = await tx.timeSlot.update({ where: { id }, data: changes });
  await auditLog(changes.isActive === false ? "TIME_SLOT_DEACTIVATED" : "TIME_SLOT_UPDATED", "TimeSlot", id, adminId, changed, tx);
  return slot;
});
