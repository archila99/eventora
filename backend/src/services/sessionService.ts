import { createHash, randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { auditLog } from "../lib/audit.js";
import { prisma } from "../lib/prisma.js";
import { Role } from "../types.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A session ends after `idle` without use, and at `max` however active it is. */
export const SESSION_LIMITS = {
  standard: { idle: 7 * DAY, max: 30 * DAY },
  admin: { idle: HOUR, max: 12 * HOUR },
} as const;
/** Recording every request would turn each read into a write. */
const TOUCH_INTERVAL = 5 * MINUTE;

const limitsFor = (role: string) => (role === Role.ADMIN ? SESSION_LIMITS.admin : SESSION_LIMITS.standard);

export interface SessionUser {
  userId: string;
  sessionId: string;
  email: string;
  name: string;
  role: Role;
  emailVerifiedAt: Date | null;
  createdAt: Date;
}

/** The token is 256 random bits, so a plain hash is enough: there is nothing to guess. */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Locks an account while its sessions, password or status change, so that none of these can slip
 * past another. NO KEY UPDATE does not block bookings, which only reference the user row.
 */
export async function lockUser(tx: Prisma.TransactionClient, userId: string) {
  const [user] = await tx.$queryRaw<Array<{ id: string; role: string; password: string; deletedAt: Date | null }>>`
    SELECT id, role, password, "deletedAt" FROM "User" WHERE id = ${userId} FOR NO KEY UPDATE`;
  return user;
}

/** Must run in a transaction that holds `lockUser`. Returns the token to put in the cookie. */
export async function insertSession(tx: Prisma.TransactionClient, userId: string, device: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await tx.session.deleteMany({ where: { userId, ...expired(now) } });
  await tx.session.create({ data: { userId, device, tokenHash: hashSessionToken(token), createdAt: now, lastUsedAt: now } });
  return token;
}

/**
 * Signs a user in. `checkedPassword` is the hash the caller compared: if it has changed since, or
 * the account was deactivated meanwhile, there is no session and the result is null.
 * `upgradedPassword` is a stronger hash of the same password, saved at the same time.
 */
export async function createSession(userId: string, device: string, checkedPassword: string, upgradedPassword?: string): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user || user.deletedAt) return null;
    if (user.password !== checkedPassword) return null;
    if (upgradedPassword) await tx.user.update({ where: { id: userId }, data: { password: upgradedPassword } });
    await auditLog("LOGIN", "User", userId, userId, undefined, tx);
    return insertSession(tx, userId, device);
  });
}

/** Loads the account as it is now, so role changes and deactivation apply to the next request. */
export async function findSession(token: string, now = new Date()): Promise<SessionUser | null> {
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    select: {
      id: true, createdAt: true, lastUsedAt: true,
      user: { select: { id: true, email: true, name: true, role: true, emailVerifiedAt: true, createdAt: true, deletedAt: true } },
    },
  });
  if (!session || session.user.deletedAt) return null;
  const { idle, max } = limitsFor(session.user.role);
  const unusedFor = now.getTime() - session.lastUsedAt.getTime();
  if (unusedFor >= idle || now.getTime() - session.createdAt.getTime() >= max) return null;
  if (unusedFor >= TOUCH_INTERVAL) {
    // Conditional, so parallel requests write once; a session ended meanwhile is not recreated.
    await prisma.session.updateMany({ where: { id: session.id, lastUsedAt: session.lastUsedAt }, data: { lastUsedAt: now } });
  }
  const { id, deletedAt: _, role, ...user } = session.user;
  return { userId: id, sessionId: session.id, role: role as Role, ...user };
}

/** The user's live sessions, most recently used first. */
export async function listSessions(user: Pick<SessionUser, "userId" | "sessionId" | "role">) {
  const { idle, max } = limitsFor(user.role);
  const now = Date.now();
  const rows = await prisma.session.findMany({
    where: { userId: user.userId, lastUsedAt: { gt: new Date(now - idle) }, createdAt: { gt: new Date(now - max) } },
    orderBy: { lastUsedAt: "desc" },
    select: { id: true, device: true, createdAt: true, lastUsedAt: true },
  });
  return rows.map((row) => ({ ...row, current: row.id === user.sessionId }));
}

/** Ends one of the user's own sessions. False if there is no such session. */
export async function endOwnSession(userId: string, sessionId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.session.deleteMany({ where: { id: sessionId, userId } });
    if (count) await auditLog("SESSION_ENDED", "User", userId, userId, undefined, tx);
    return count > 0;
  });
}

/** The lock makes a login that is under way finish before or after this, never in the middle. */
export async function endAllSessions(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    await tx.session.deleteMany({ where: { userId } });
    await auditLog("LOGOUT_EVERYWHERE", "User", userId, userId, undefined, tx);
  });
}

export async function deleteExpiredSessions(now: Date): Promise<void> {
  await prisma.session.deleteMany({ where: expired(now) });
}

/** Returns whose session it was, or null if it had already ended. */
export async function endSession(token: string): Promise<string | null> {
  const [ended] = await prisma.$queryRaw<Array<{ userId: string }>>`
    DELETE FROM "Session" WHERE "tokenHash" = ${hashSessionToken(token)} RETURNING "userId"`;
  return ended?.userId ?? null;
}

function expired(now: Date) {
  const { idle, max } = SESSION_LIMITS.standard;
  return { OR: [{ lastUsedAt: { lte: new Date(now.getTime() - idle) } }, { createdAt: { lte: new Date(now.getTime() - max) } }] };
}
