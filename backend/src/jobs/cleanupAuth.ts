import { prisma } from "../lib/prisma.js";
import { deleteExpiredSessions } from "../services/sessionService.js";
import { CHALLENGE_LIFETIME_MS } from "../services/signupService.js";

const INTERVAL_MS = 10 * 60 * 1000;

/** Deletes what can no longer be used, including the password hashes of unfinished sign-ups. */
export async function cleanupAuth(now = new Date()): Promise<void> {
  await prisma.signupChallenge.deleteMany({ where: { createdAt: { lte: new Date(now.getTime() - CHALLENGE_LIFETIME_MS) } } });
  await prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lte: now } } });
  await prisma.authThrottle.deleteMany({ where: { expiresAt: { lte: now } } });
  await deleteExpiredSessions(now);
}

export function startAuthCleanupJob() {
  const run = () => cleanupAuth().catch(() => console.error("[cleanupAuth] failed; will retry on the next run"));
  const timer = setInterval(() => { void run(); }, INTERVAL_MS);
  void run();
  return () => clearInterval(timer);
}
