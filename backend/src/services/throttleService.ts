import { RequestError } from "../lib/httpSecurity.js";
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
} satisfies Record<string, Limit>;

/**
 * Counts one use and says whether it is within the limit. The count lives in PostgreSQL and rises
 * in one statement, so parallel requests, several processes and restarts cannot get around it.
 * Windows are fixed and end together (days at midnight UTC). Subjects are stored only as hashes.
 */
export async function countUse(limit: Limit, subject: string, now = Date.now()): Promise<{ allowed: boolean; retryAfter: number }> {
  const windowEnd = (Math.floor(now / limit.windowMs) + 1) * limit.windowMs;
  const key = authHmac("throttle", limit.name, subject, windowEnd);
  const [{ count }] = await prisma.$queryRaw<Array<{ count: number }>>`
    INSERT INTO "AuthThrottle" (key, count, "expiresAt") VALUES (${key}, 1, ${utc(new Date(windowEnd))})
    ON CONFLICT (key) DO UPDATE SET count = "AuthThrottle".count + 1 RETURNING count`;
  return { allowed: count <= limit.max, retryAfter: Math.ceil((windowEnd - now) / 1000) };
}

export async function enforce(limit: Limit, subject: string): Promise<void> {
  const { allowed, retryAfter } = await countUse(limit, subject);
  if (!allowed) throw new RequestError(429, "Too many attempts. Please try again later.", retryAfter);
}
