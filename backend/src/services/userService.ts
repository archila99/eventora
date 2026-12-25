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
 * Closes an account without deleting anything. Its sessions end, its holds are released, and an artist's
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

    // With the account locked, it can't publish or reserve anything new. All its events are locked in
    // one go, because the lock order puts every event before any reservation.
    await tx.$queryRaw`
      SELECT id FROM "Event" WHERE "artistId" = ${userId}
        OR id IN (SELECT "eventId" FROM "Reservation" WHERE "userId" = ${userId} AND status = 'ACTIVE') ORDER BY id FOR UPDATE`;
    const now = await databaseNow(tx);
    const released = await releaseHoldsOf(tx, userId, now);
    const hidden = await tx.event.updateMany({ where: { artistId: userId, startsAt: { gt: now } }, data: { accountRestrictedAt: now } });
    await tx.user.update({ where: { id: userId }, data: { deletedAt: now } });
    await tx.session.deleteMany({ where: { userId } });
    await auditLog("USER_DEACTIVATED", "User", userId, adminId, { reason, reservationsReleased: released.reservations, eventsHidden: hidden.count }, tx);
    return { changed: true };
  });
}

/**
 * Opens an account again. The person has to log in anew, and released holds are not brought back. Only
 * the restriction that came with the deactivation is lifted: moderated events and comments stay hidden.
 */
export async function reactivateUser(userId: string, adminId: string, reason: string): Promise<void> {
  await bookingTransaction(async (tx) => {
    const { actor, target } = await lockActorAndTarget(tx, adminId, userId);
    if (!target) throw new RequestError(404, "User not found");
    authorize(canReactivateAccount(actor, target));
    await tx.$queryRaw`SELECT id FROM "Event" WHERE "artistId" = ${userId} AND "accountRestrictedAt" IS NOT NULL ORDER BY id FOR UPDATE`;
    const lifted = await tx.event.updateMany({ where: { artistId: userId, accountRestrictedAt: { not: null } }, data: { accountRestrictedAt: null } });
    await tx.user.update({ where: { id: userId }, data: { deletedAt: null } });
    // There should be none. An old one must never work again.
    await tx.session.deleteMany({ where: { userId } });
    await auditLog("USER_REACTIVATED", "User", userId, adminId, { reason, restrictionsLifted: lifted.count }, tx);
  });
}
