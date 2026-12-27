import { config } from "../config/env.js";
import { RequestError } from "../lib/requestError.js";
import { authHmac } from "../lib/authHmac.js";
import { prisma, utc } from "../lib/prisma.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type Limit = { name: string; max: number; windowMs: number };
export const LIMITS = {
  signupPerAddressHour: { name: "signup-ip-hour", max: 10, windowMs: HOUR },
  signupPerEmailHour: { name: "signup-email-hour", max: 5, windowMs: HOUR },
  signupPerEmailDay: { name: "signup-email-day", max: 10, windowMs: DAY },
  // Only failures stay counted. The first rule stops guessing; the other two slow down guessing
  // spread over many clients or accounts. They end by themselves: a permanent lock would let
  // anyone lock a real user out.
  loginPerAccountAndAddress: { name: "login-pair", max: 5, windowMs: 15 * MINUTE },
  loginPerAccount: { name: "login-account", max: 100, windowMs: HOUR },
  loginPerAddress: { name: "login-ip", max: 100, windowMs: 15 * MINUTE },
  resetPerAddress: { name: "reset-ip", max: 10, windowMs: HOUR },
  resetPerEmail: { name: "reset-email", max: 3, windowMs: HOUR },
  resetPerEmailDay: { name: "reset-email-day", max: 6, windowMs: DAY },
  /** For everybody together. Whoever reaches it is not told. */
  resetEmails: { name: "reset-emails", max: config.resetEmailsPerDay, windowMs: DAY },
  passwordCheck: { name: "password-check", max: 5, windowMs: 15 * MINUTE },
  comments: { name: "comments", max: config.limits.commentsPer10Minutes, windowMs: 10 * MINUTE },
} satisfies Record<string, Limit>;

export type Use = { key: string; count: number; allowed: boolean; retryAfter: number };

function currentKey(limit: Limit, subject: string, now: number) {
  const windowEnd = (Math.floor(now / limit.windowMs) + 1) * limit.windowMs;
  return { windowEnd, key: authHmac("throttle", limit.name, subject, windowEnd) };
}

/**
 * Counts one use and says whether it is within the limit. The count lives in PostgreSQL and rises
 * in one statement, so parallel requests, several processes and restarts cannot get around it.
 * Windows are fixed and end together (days at midnight UTC). Subjects are stored only as hashes.
 */
export async function countUse(limit: Limit, subject: string, now = Date.now()): Promise<Use> {
  const { windowEnd, key } = currentKey(limit, subject, now);
  const [{ count }] = await prisma.$queryRaw<Array<{ count: number }>>`
    INSERT INTO "AuthThrottle" (key, count, "expiresAt") VALUES (${key}, 1, ${utc(new Date(windowEnd))})
    ON CONFLICT (key) DO UPDATE SET count = "AuthThrottle".count + 1 RETURNING count`;
  return { key, count, allowed: count <= limit.max, retryAfter: Math.ceil((windowEnd - now) / 1000) };
}

/** Takes back a use that turned out to be legitimate. */
export async function refundUse(use: Use): Promise<void> {
  await prisma.authThrottle.updateMany({ where: { key: use.key, count: { gt: 0 } }, data: { count: { decrement: 1 } } });
}

/** Forgets all earlier uses in this window. */
export async function resetUses(use: Pick<Use, "key">): Promise<void> {
  await prisma.authThrottle.deleteMany({ where: { key: use.key } });
}

export const forgetUses = (limit: Limit, subject: string) => resetUses(currentKey(limit, subject, Date.now()));

export function tooManyAttempts(retryAfter: number): RequestError {
  const minutes = Math.ceil(retryAfter / 60);
  return new RequestError(429, `Too many attempts. Please try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`, retryAfter);
}

export async function enforce(limit: Limit, subject: string): Promise<void> {
  const { allowed, retryAfter } = await countUse(limit, subject);
  if (!allowed) throw tooManyAttempts(retryAfter);
}
