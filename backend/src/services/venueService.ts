import type { Prisma } from "@prisma/client";
import { auditLog } from "../lib/audit.js";
import { bookingTransaction } from "../lib/bookingTransaction.js";
import { lockActor } from "../lib/locks.js";
import { authorize, canManageVenues } from "../lib/policy.js";
import { RequestError } from "../lib/requestError.js";

export type LocationInput = { name: string; maxCapacity: number };
export type TimeSlotInput = { name: string; startTime: string; endTime: string };
type Changes<T> = Partial<T> & { isActive?: boolean };

/** Runs one administrator change to a venue or time slot. */
const asAdmin = <T>(adminId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) => bookingTransaction(async (tx) => {
  authorize(canManageVenues(await lockActor(tx, adminId)));
  return work(tx);
});

/** Only what really changes, as { field: { from, to } }. */
function difference(before: Record<string, unknown>, changes: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(changes).filter(([key, to]) => to !== undefined && to !== before[key])
    .map(([key, to]) => [key, { from: before[key], to }])) as Prisma.InputJsonObject;
}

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
  const location = await tx.location.update({ where: { id }, data: changes });
  await auditLog(changes.isActive === false ? "LOCATION_DEACTIVATED" : "LOCATION_UPDATED", "Location", id, adminId, changed, tx);
  return location;
});

export const createTimeSlot = (adminId: string, data: TimeSlotInput) => asAdmin(adminId, async (tx) => {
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
  const slot = await tx.timeSlot.update({ where: { id }, data: changes });
  await auditLog(changes.isActive === false ? "TIME_SLOT_DEACTIVATED" : "TIME_SLOT_UPDATED", "TimeSlot", id, adminId, changed, tx);
  return slot;
});
