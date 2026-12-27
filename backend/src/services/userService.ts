import type { Prisma } from "@prisma/client";
import { auditLog } from "../lib/audit.js";
import { bookingTransaction, databaseNow } from "../lib/bookingTransaction.js";
import { lockActorAndTarget } from "../lib/locks.js";
import { authorize, canDeactivateAccount, canReactivateAccount } from "../lib/policy.js";
import { RequestError } from "../lib/requestError.js";
import { releaseHoldsOf } from "./bookingService.js";

export async function createVerifiedUser(
  db: Prisma.TransactionClient,
  args: { email: string; passwordHash: string; name: string; role: string },
) {
  return db.user.create({
    data: {
      email: args.email,
      password: args.passwordHash,
      name: args.name,
      role: args.role,
      emailVerifiedAt: new Date(),
    },
    select: { id: true, email: true, name: true, role: true, createdAt: true, emailVerifiedAt: true },
  });
}

/**
 * With the account locked, it can't publish or reserve anything new. All its events are locked in one go, because
 * the lock order puts every event before any reservation.
 */
export const lockEventsOf = (tx: Prisma.TransactionClient, userId: string) => tx.$queryRaw`
  SELECT id FROM "Event" WHERE "artistId" = ${userId}
    OR id IN (SELECT "eventId" FROM "Reservation" WHERE "userId" = ${userId} AND status = 'ACTIVE') ORDER BY id FOR UPDATE`;

/** Takes an account out of use. The caller holds the locks on it and its events. */
export async function suspend(tx: Prisma.TransactionClient, userId: string, now: Date) {
  const released = await releaseHoldsOf(tx, userId, now);
  const hidden = await tx.event.updateMany({ where: { artistId: userId, startsAt: { gt: now }, accountRestrictedAt: null }, data: { accountRestrictedAt: now } });
  await tx.user.update({ where: { id: userId }, data: { deletedAt: now } });
  await tx.session.deleteMany({ where: { userId } });
  await tx.passwordResetToken.deleteMany({ where: { userId } });
  return { reservationsReleased: released.reservations, eventsHidden: hidden.count };
}

/**
 * Suspends an account without deleting anything; closureService closes one for good. Its sessions end, its holds are released, and an artist's
 * upcoming events disappear from public view. Those are not cancelled: sold tickets stay valid and the
 * venue stays taken until an administrator decides. Comments and purchases stay as they are.
 *
 * Doing it again changes and records nothing, so the first time, person and reason are kept.
 */
export async function deactivateUser(userId: string, adminId: string, reason?: string): Promise<{ changed: boolean }> {
  return bookingTransaction(async (tx) => {
    const { actor, target } = await lockActorAndTarget(tx, adminId, userId);
    if (!target) throw new RequestError(404, "User not found");
    authorize(canDeactivateAccount(actor, target));
    if (target.deletedAt) return { changed: false };

    await lockEventsOf(tx, userId);
    const effects = await suspend(tx, userId, await databaseNow(tx));
    await auditLog("USER_DEACTIVATED", "User", userId, adminId, { reason, ...effects }, tx);
    return { changed: true };
  });
}

/**
 * Opens an account again. The person has to log in anew, and released holds are not brought back. Only
 * the restriction that came with the deactivation is lifted: moderated events and comments stay hidden.
 * A permanent closure that is still pending is called off.
 */
export async function reactivateUser(userId: string, adminId: string, reason: string): Promise<void> {
  await bookingTransaction(async (tx) => {
    const { actor, target } = await lockActorAndTarget(tx, adminId, userId);
    if (!target) throw new RequestError(404, "User not found");
    authorize(canReactivateAccount(actor, target));
    await tx.$queryRaw`SELECT id FROM "Event" WHERE "artistId" = ${userId} AND "accountRestrictedAt" IS NOT NULL ORDER BY id FOR UPDATE`;
    const lifted = await tx.event.updateMany({ where: { artistId: userId, accountRestrictedAt: { not: null } }, data: { accountRestrictedAt: null } });
    await tx.user.update({ where: { id: userId }, data: { deletedAt: null, closureDueAt: null } });
    // There should be none. An old one must never work again.
    await tx.session.deleteMany({ where: { userId } });
    await auditLog("USER_REACTIVATED", "User", userId, adminId, { reason, restrictionsLifted: lifted.count, ...(target.closureDueAt && { closureCalledOff: true }) }, tx);
  });
}
