import { randomBytes } from "crypto";
import { auditLog } from "../lib/audit.js";
import { hashPassword, needsRehash, verifyPassword } from "../lib/password.js";
import { prisma } from "../lib/prisma.js";
import { createSession } from "./sessionService.js";
import { countUse, LIMITS, refundUse, resetUses, tooManyAttempts } from "./throttleService.js";

/** Checked when there is no account, so that the answer takes as long as for a real one. */
let decoyHash: Promise<string> | undefined;
const decoy = () => (decoyHash ??= hashPassword(randomBytes(32).toString("base64url")));

/** Returns the session token and user, or null for any wrong combination, without saying which part was wrong. */
export async function login(email: string, password: string, clientAddress: string, device: string) {
  // Counted before the password is checked, so parallel guesses can't all pass an unchanged counter.
  const address = await countUse(LIMITS.loginPerAddress, clientAddress);
  if (!address.allowed) throw tooManyAttempts(address.retryAfter);
  // Typed addresses are counted whether or not they have an account, so the limit reveals nothing.
  const pair = await countUse(LIMITS.loginPerAccountAndAddress, JSON.stringify([email, clientAddress]));
  const user = await prisma.user.findUnique({ where: { email } });
  if (!pair.allowed) {
    // Once per window: an attacker must not be able to flood the audit log.
    if (user && pair.count === LIMITS.loginPerAccountAndAddress.max + 1) await auditLog("LOGIN_BLOCKED", "User", user.id, user.id, undefined, prisma);
    throw tooManyAttempts(pair.retryAfter);
  }
  const account = await countUse(LIMITS.loginPerAccount, email);
  if (!account.allowed) throw tooManyAttempts(account.retryAfter);

  const matches = await verifyPassword(password, user?.password ?? (await decoy()));
  if (!user || user.deletedAt || !matches) {
    // The typed address of an unknown account is not recorded: people type passwords there by mistake.
    if (user) await auditLog("LOGIN_FAILED", "User", user.id, user.id, undefined, prisma);
    return null;
  }
  const token = await createSession(user.id, device, user.password, needsRehash(user.password) ? await hashPassword(password) : undefined);
  if (!token) return null;
  await Promise.all([resetUses(pair), refundUse(account), refundUse(address)]);
  return { token, user };
}
