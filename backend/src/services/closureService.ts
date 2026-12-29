import type { Prisma } from "@prisma/client";
import { auditLog } from "../lib/audit.js";
import { bookingTransaction, databaseNow } from "../lib/bookingTransaction.js";
import { lockActorAndTarget, lockActor, lockUser } from "../lib/locks.js";
import { authorize, canDeactivateAccount, type Actor } from "../lib/policy.js";
import { prisma } from "../lib/prisma.js";
import { RequestError } from "../lib/requestError.js";
import { Role } from "../types.js";
import { cancelLocked } from "./bookingService.js";
import { deletePhotos } from "./photoService.js";
import { lockEventsOf, suspend } from "./userService.js";

/*
 * Closing an account for good and erasing what identifies its owner. Only the operator commands and the nightly
 * maintenance use this file, connected as the owner of the schema: emptying old audit details needs a right that the
 * running application does not have. tests/repository.test.ts checks that no HTTP code imports it.
 */

export const CLOSURE_DAYS = 30;
const DAY = 86_400_000;
/** The database checks these three: see the constraint User_anonymised_complete. */
export const ERASED = { name: "Deleted account", password: "!", email: (id: string) => `erased-${id.toLowerCase()}@erased.invalid` };
const ORGANISER_LEFT = "The organiser's account was closed.";
const REMOVED = "Removed";
/** Records whose details can hold what somebody wrote: a title, a description or a reason. */
const WITH_TEXT = ["USER_DEACTIVATED", "USER_REACTIVATED", "EVENT_EDITED", "EVENT_CANCELLED", "EVENT_HIDDEN", "EVENT_RESTORED", "COMMENT_HIDDEN", "COMMENT_RESTORED"];

/** `null` is the maintenance process, which only carries out what an administrator decided before. */
async function lockBoth(tx: Prisma.TransactionClient, adminId: string | null, userId: string) {
  const { actor, target } = adminId ? await lockActorAndTarget(tx, adminId, userId)
    : { actor: { id: "", role: Role.ADMIN, active: true, verified: true } satisfies Actor, target: await lockUser(tx, userId) };
  if (!target) throw new RequestError(404, "User not found");
  // The rule for deactivating: administrators only, and never an administrator's account.
  authorize(canDeactivateAccount(actor, target));
  return target;
}

/** Nobody can sign in any more, and the personal data goes in 30 days. Until then an administrator can reactivate the account. */
export async function scheduleClosure(userId: string, adminId: string): Promise<{ changed: boolean; dueAt: Date | null }> {
  return bookingTransaction(async (tx) => {
    const target = await lockBoth(tx, adminId, userId);
    if (target.anonymisedAt || target.closureDueAt) return { changed: false, dueAt: target.closureDueAt };
    await lockEventsOf(tx, userId);
    const now = await databaseNow(tx);
    const effects = target.deletedAt ? {} : await suspend(tx, userId, now);
    const dueAt = new Date(now.getTime() + CLOSURE_DAYS * DAY);
    const { email } = await tx.user.update({ where: { id: userId }, data: { closureDueAt: dueAt }, select: { email: true } });
    await tx.signupChallenge.deleteMany({ where: { email } });
    await auditLog("ACCOUNT_CLOSURE_SCHEDULED", "User", userId, adminId, { dueAt: dueAt.toISOString(), ...effects }, tx);
    return { changed: true, dueAt };
  });
}

/**
 * Removes everything that identifies the person, or nothing if any part fails. Bookings, tickets and comments stay, tied to an
 * account without a name. An artist's upcoming events are cancelled and refunded like any others. Doing it again changes
 * nothing. What people wrote themselves may still name somebody: see `textOf`.
 */
export async function eraseAccount(userId: string, adminId: string | null, { removeComments = false, onlyIfDue = false } = {}): Promise<{ changed: boolean; eventsCancelled: number }> {
  return bookingTransaction(async (tx) => {
    const target = await lockBoth(tx, adminId, userId);
    if (target.anonymisedAt) return { changed: false, eventsCancelled: 0 };
    await lockEventsOf(tx, userId);
    const now = await databaseNow(tx);
    // Reactivated since the maintenance looked for due accounts.
    if (onlyIfDue && !(target.closureDueAt && target.closureDueAt <= now)) return { changed: false, eventsCancelled: 0 };
    if (!target.deletedAt) await suspend(tx, userId, now);
    const upcoming = await tx.event.findMany({ where: { artistId: userId, status: "APPROVED", startsAt: { gt: now } }, select: { id: true } });
    // In the artist's name, because it is their departure that ends the event.
    if (upcoming.length) await cancelLocked(tx, upcoming.map((e) => e.id), userId, ORGANISER_LEFT, now);

    const { email } = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
    await tx.signupChallenge.deleteMany({ where: { email } });
    await tx.session.deleteMany({ where: { userId } });
    await tx.passwordResetToken.deleteMany({ where: { userId } });
    await tx.verificationCode.deleteMany({ where: { userId } });
    await tx.user.update({ where: { id: userId }, data: {
      email: ERASED.email(userId), name: ERASED.name, password: ERASED.password, emailVerifiedAt: null, closureDueAt: null, anonymisedAt: now,
    } });

    // A photo can show the person, and unlike text nobody can search it.
    await deletePhotos(tx, { artistId: userId });
    // Text that nobody can see needs no waiting period here. A moderator's reason may describe the person.
    await tx.eventComment.updateMany({ where: { userId, hiddenAt: { not: null } }, data: { hiddenReason: REMOVED } });
    if (removeComments) await tx.eventComment.updateMany({ where: { userId, withdrawnAt: null }, data: { withdrawnAt: now } });
    const emptied = await tx.eventComment.updateMany({ where: { userId, content: { not: "" }, OR: [{ withdrawnAt: { not: null } }, { hiddenAt: { not: null } }] }, data: { content: "" } });
    await redactAudit(tx, userId);
    await auditLog("ACCOUNT_ERASED", "User", userId, adminId, { scheduled: !!target.closureDueAt, eventsCancelled: upcoming.length, commentsEmptied: emptied.count }, tx);
    return { changed: true, eventsCancelled: upcoming.length };
  });
}

/** Empties the details of old records about this person, their events and their comments. What happened, when and by whom stays. */
const redactAudit = (tx: Prisma.TransactionClient, userId: string) => tx.$executeRaw`
  UPDATE "AuditLog" SET details = NULL WHERE details IS NOT NULL AND action = ANY(${WITH_TEXT}) AND (
    "entityType" = 'User' AND "entityId" = ${userId}
    OR "entityType" = 'Event' AND "entityId" IN (SELECT id FROM "Event" WHERE "artistId" = ${userId})
    OR "entityType" = 'EventComment' AND "entityId" IN (SELECT id FROM "EventComment" WHERE "userId" = ${userId}))`;

export type Text = { kind: "comment" | "event"; id: string; text: string };

/** What an account wrote and everyone can still read, or what contains a phrase, so that a person can judge it. */
export async function textOf(by: { userId: string } | { phrase: string }): Promise<Text[]> {
  const phrase = "phrase" in by ? { contains: by.phrase, mode: "insensitive" as const } : undefined;
  const [comments, events] = await Promise.all([
    prisma.eventComment.findMany({ where: { content: phrase ?? { not: "" }, ...("userId" in by && { userId: by.userId }) }, select: { id: true, content: true }, orderBy: { createdAt: "asc" } }),
    prisma.event.findMany({
      where: phrase ? { OR: [{ title: phrase }, { description: phrase }, { cancellationReason: phrase }, { hiddenReason: phrase }] } : { artistId: (by as { userId: string }).userId },
      select: { id: true, title: true, description: true, cancellationReason: true, hiddenReason: true }, orderBy: { createdAt: "asc" },
    }),
  ]);
  return [
    ...comments.map((c) => ({ kind: "comment" as const, id: c.id, text: c.content })),
    ...events.map(({ id, ...e }) => ({ kind: "event" as const, id, text: Object.values(e).filter(Boolean).join(" | ") })),
  ];
}

/** Removes one text after a person has read it. The comment keeps its place and the event its bookings. */
export async function redact(kind: Text["kind"], id: string, adminId: string | null): Promise<void> {
  await bookingTransaction(async (tx) => {
    if (adminId) authorize(canDeactivateAccount(await lockActor(tx, adminId), { role: Role.USER }));
    const entityType = kind === "event" ? "Event" : "EventComment";
    if (kind === "event") {
      const [event] = await tx.$queryRaw<Array<{ cancellationReason: string | null; hiddenReason: string | null }>>`
        SELECT "cancellationReason", "hiddenReason" FROM "Event" WHERE id = ${id} FOR UPDATE`;
      if (!event) throw new RequestError(404, "Event not found");
      await deletePhotos(tx, { eventId: id });
      await tx.event.update({ where: { id }, data: { title: "Untitled event", description: null, cancellationReason: event.cancellationReason && REMOVED, hiddenReason: event.hiddenReason && REMOVED } });
    } else {
      const [comment] = await tx.$queryRaw<Array<{ withdrawnAt: Date | null; hiddenReason: string | null }>>`
        SELECT "withdrawnAt", "hiddenReason" FROM "EventComment" WHERE id = ${id} FOR NO KEY UPDATE`;
      if (!comment) throw new RequestError(404, "Comment not found");
      await tx.eventComment.update({ where: { id }, data: { content: "", withdrawnAt: comment.withdrawnAt ?? (await databaseNow(tx)), hiddenReason: comment.hiddenReason && REMOVED } });
    }
    await tx.$executeRaw`UPDATE "AuditLog" SET details = NULL WHERE "entityType" = ${entityType} AND "entityId" = ${id} AND action = ANY(${WITH_TEXT}) AND details IS NOT NULL`;
    await auditLog(kind === "event" ? "EVENT_REDACTED" : "COMMENT_REDACTED", entityType, id, adminId, undefined, tx);
  });
}
