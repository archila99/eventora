import { Prisma } from "@prisma/client";
import { z } from "zod";
import { auditLog } from "../lib/audit.js";
import { bookingTransaction } from "../lib/bookingTransaction.js";
import { emailAddress } from "../lib/emailAddress.js";
import { lockActorAndTarget } from "../lib/locks.js";
import { authorize, canDeactivateAccount } from "../lib/policy.js";
import { RequestError } from "../lib/requestError.js";
import { characters } from "../lib/validation.js";

/*
 * Answers requests for a copy or a correction of personal data. Only the operator command uses this file, after a person
 * has checked who is asking: see deploy/RUNBOOK.md. tests/repository.test.ts checks that no HTTP code imports it.
 */

async function lockTarget(tx: Prisma.TransactionClient, adminId: string, userId: string) {
  const { actor, target } = await lockActorAndTarget(tx, adminId, userId);
  if (!target) throw new RequestError(404, "User not found");
  // The rule for deactivating: administrators only, and never an administrator's account.
  authorize(canDeactivateAccount(actor, target));
  if (target.anonymisedAt) throw new RequestError(409, "This account was erased already.");
}

const event = { select: { id: true, title: true, date: true } } as const;

/**
 * Everything the database holds about one person. Every column is named, so that a new one is never handed out by accident.
 * Leaves out password hashes, tokens, session IDs, and which administrator decided something. Text by other people is not included.
 */
export async function personalDataOf(userId: string, adminId: string) {
  return bookingTransaction(async (tx) => {
    await lockTarget(tx, adminId, userId);
    const mine = { where: { userId }, orderBy: { createdAt: "asc" as const } };
    const account = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, createdAt: true, updatedAt: true, emailVerifiedAt: true, deletedAt: true, closureDueAt: true },
    });
    const data = {
      account,
      sessions: await tx.session.findMany({ ...mine, select: { device: true, createdAt: true, lastUsedAt: true } }),
      reservations: await tx.reservation.findMany({ ...mine, select: { id: true, quantity: true, status: true, cancellationReason: true, createdAt: true, expiresAt: true, event } }),
      tickets: await tx.ticket.findMany({ ...mine, select: { id: true, reservationId: true, status: true, createdAt: true, purchasedAt: true, refundedAt: true, refundReason: true, event } }),
      comments: await tx.eventComment.findMany({ ...mine, select: { id: true, content: true, createdAt: true, withdrawnAt: true, hiddenAt: true, hiddenReason: true, event } }),
      events: await tx.event.findMany({
        where: { artistId: userId }, orderBy: { createdAt: "asc" },
        select: { id: true, title: true, description: true, imageUrl: true, date: true, capacity: true, status: true, createdAt: true, cancelledAt: true, cancellationReason: true, hiddenAt: true, hiddenReason: true },
      }),
      ownActions: await tx.auditLog.findMany({ ...mine, select: { action: true, entityType: true, entityId: true, details: true, createdAt: true } }),
      decisionsAboutTheAccount: await tx.auditLog.findMany({
        where: { entityType: "User", entityId: userId, NOT: { userId } }, orderBy: { createdAt: "asc" }, select: { action: true, details: true, createdAt: true },
      }),
    };
    await auditLog("PERSONAL_DATA_EXPORTED", "User", userId, adminId, undefined, tx);
    return data;
  });
}

const personName = z.string().trim().check(characters(1, 100));

/**
 * Corrects a name or an email address. The operator has checked that the person owns a new address, so it counts as verified. It is
 * what they sign in with, so every session and reset link ends. The audit record says what kind of data changed, never the values.
 */
export async function correctAccount(userId: string, adminId: string, field: "name" | "email", value: string): Promise<void> {
  const parsed = (field === "name" ? personName : emailAddress).safeParse(value.trim());
  if (!parsed.success) throw new RequestError(400, field === "name" ? "A name must have 1 to 100 characters." : "That is not a valid email address.");
  try {
    await bookingTransaction(async (tx) => {
      await lockTarget(tx, adminId, userId);
      await tx.user.update({ where: { id: userId }, data: field === "name" ? { name: parsed.data } : { email: parsed.data, emailVerifiedAt: new Date() } });
      if (field === "email") {
        await tx.session.deleteMany({ where: { userId } });
        await tx.passwordResetToken.deleteMany({ where: { userId } });
        await tx.signupChallenge.deleteMany({ where: { email: parsed.data } });
      }
      await auditLog("ACCOUNT_CORRECTED", "User", userId, adminId, { field }, tx);
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new RequestError(409, "Another account uses this email address.");
    throw error;
  }
}
