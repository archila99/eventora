import type { Prisma } from "@prisma/client";
import { RequestError } from "./requestError.js";
import type { Actor } from "./policy.js";
import type { Role } from "../types.js";

/*
 * Lock order for every transaction, to prevent deadlocks. Skip levels, but never go back up:
 *
 *   User -> Event -> Reservation -> Ticket -> Location -> TimeSlot -> EventComment -> EventPhoto
 *
 * Several rows of one kind are locked in id order. docs/AUTHORIZATION.md explains the lock modes.
 */

type AccountRow = { id: string; role: string; password: string; deletedAt: Date | null; emailVerifiedAt: Date | null; closureDueAt: Date | null; anonymisedAt: Date | null };

const toActor = (row: AccountRow): Actor =>
  ({ id: row.id, role: row.role as Role, active: !row.deletedAt, verified: !!row.emailVerifiedAt });

/**
 * Locks an account while its sessions, password or status change, so that none of these can slip
 * past another. NO KEY UPDATE does not block rows that merely reference the user, such as audit records.
 */
export async function lockUser(tx: Prisma.TransactionClient, userId: string): Promise<AccountRow | undefined> {
  const [user] = await tx.$queryRaw<AccountRow[]>`
    SELECT id, role, password, "deletedAt", "emailVerifiedAt", "closureDueAt", "anonymisedAt" FROM "User" WHERE id = ${userId} FOR NO KEY UPDATE`;
  return user;
}

/**
 * The person making a change, as they are now. SHARE lets one person do several things at once but
 * makes deactivation wait, so nobody can finish a change after losing their account.
 */
export async function lockActor(tx: Prisma.TransactionClient, userId: string): Promise<Actor> {
  const [user] = await tx.$queryRaw<AccountRow[]>`
    SELECT id, role, password, "deletedAt", "emailVerifiedAt", "closureDueAt", "anonymisedAt" FROM "User" WHERE id = ${userId} FOR SHARE`;
  return signedIn(user && toActor(user));
}

/** As lockActor, but the person's own changes also wait for each other. For limits per account. */
export async function lockActorExclusively(tx: Prisma.TransactionClient, userId: string): Promise<Actor> {
  const user = await lockUser(tx, userId);
  return signedIn(user && toActor(user));
}

/** An administrator and the account they are changing. */
export async function lockActorAndTarget(tx: Prisma.TransactionClient, actorId: string, targetId: string) {
  if (actorId === targetId) {
    const target = await lockUser(tx, targetId);
    return { actor: signedIn(target && toActor(target)), target };
  }
  if (actorId < targetId) {
    const actor = await lockActor(tx, actorId);
    return { actor, target: await lockUser(tx, targetId) };
  }
  const target = await lockUser(tx, targetId);
  return { actor: await lockActor(tx, actorId), target };
}

function signedIn(actor: Actor | undefined): Actor {
  if (!actor?.active) throw new RequestError(401, "Please log in");
  return actor;
}
