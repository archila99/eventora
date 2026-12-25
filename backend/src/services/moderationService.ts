import { auditLog } from "../lib/audit.js";
import { bookingTransaction, databaseNow, lockEvent } from "../lib/bookingTransaction.js";
import { lockActor } from "../lib/locks.js";
import { authorize, canHideEvent, canRestoreEvent } from "../lib/policy.js";

/*
 * Moderation decides what the public can see and nothing else. It never cancels, refunds or deletes.
 * The row holds the current state; the audit log holds the whole history, with every reason.
 */

/** Takes an event out of public view and pauses booking. Sold tickets stay valid and the venue stays taken. */
export async function hideEvent(eventId: string, adminId: string, reason: string): Promise<void> {
  await bookingTransaction(async (tx) => {
    const actor = await lockActor(tx, adminId);
    authorize(canHideEvent(actor, await lockEvent(tx, eventId)));
    await tx.event.update({ where: { id: eventId }, data: { hiddenAt: await databaseNow(tx), hiddenById: adminId, hiddenReason: reason } });
    await auditLog("EVENT_HIDDEN", "Event", eventId, adminId, { reason }, tx);
  });
}

/** Lifts the moderation restriction only. A cancelled event stays cancelled, and a deactivated artist's stays hidden. */
export async function restoreEvent(eventId: string, adminId: string, reason: string): Promise<void> {
  await bookingTransaction(async (tx) => {
    const actor = await lockActor(tx, adminId);
    authorize(canRestoreEvent(actor, await lockEvent(tx, eventId)));
    await tx.event.update({ where: { id: eventId }, data: { hiddenAt: null, hiddenById: null, hiddenReason: null } });
    await auditLog("EVENT_RESTORED", "Event", eventId, adminId, { reason }, tx);
  });
}
