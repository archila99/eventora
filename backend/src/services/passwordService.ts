import { randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { config } from "../config/env.js";
import { emailSender } from "../email/index.js";
import { auditLog } from "../lib/audit.js";
import { inBackground } from "../lib/background.js";
import { requireHuman } from "../lib/botCheck.js";
import { log } from "../lib/log.js";
import { RequestError } from "../lib/requestError.js";
import { newPasswordProblem } from "../lib/breachCheck.js";
import { hashPassword, passwordProblem, verifyPassword } from "../lib/password.js";
import { lockUser } from "../lib/locks.js";
import { prisma } from "../lib/prisma.js";
import { Role } from "../types.js";
import { hashSessionToken, insertSession, type SessionUser } from "./sessionService.js";
import { countUse, enforce, forgetUses, LIMITS, resetUses, tooManyAttempts } from "./throttleService.js";

export const RESET_MINUTES = 30;
const forgotUrl = `${config.frontendOrigin}/forgot-password`;
const invalidLink = () => new RequestError(400, "This link has expired or was already used. Please ask for a new one.");

/**
 * Accepts every address with the same reply. The work happens after the reply, because sending an
 * email takes long enough to reveal that the account exists.
 */
export async function requestPasswordReset(email: string, clientAddress: string, botToken?: string): Promise<void> {
  await enforce(LIMITS.resetPerAddress, clientAddress);
  await requireHuman(botToken, "password_reset");
  await enforce(LIMITS.resetPerEmail, email);
  await enforce(LIMITS.resetPerEmailDay, email);
  inBackground("sendResetLink", () => sendResetLink(email));
}

async function sendResetLink(email: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true, deletedAt: true } });
  // Administrators can't reset by email: whoever got into their mailbox would control Eventora.
  if (!user || user.deletedAt || user.role === Role.ADMIN) return;
  // Only real emails count. The reply was sent already, so reaching the limit reveals nothing.
  if (!(await countUse(LIMITS.resetEmails, "all")).allowed) return log("error", "reset_email_limit_reached");
  const token = randomBytes(32).toString("base64url");
  const row = await prisma.$transaction(async (tx) => {
    await auditLog("PASSWORD_RESET_REQUESTED", "User", user.id, user.id, undefined, tx);
    return tx.passwordResetToken.create({ data: {
      userId: user.id, tokenHash: hashSessionToken(token), expiresAt: new Date(Date.now() + RESET_MINUTES * 60_000),
    } });
  });
  // After the # so that the token is never sent to a server while the page loads, or logged there.
  await emailSender.send({ to: email, template: "passwordReset", idempotencyKey: `reset/${row.id}`,
    data: { url: `${config.frontendOrigin}/reset-password#token=${token}`, minutes: RESET_MINUTES } });
}

/** Uses the link once, sets the password and signs the account out everywhere, or does none of these. */
export async function resetPassword(token: string, password: string, clientAddress: string): Promise<void> {
  const where = { tokenHash: hashSessionToken(token), expiresAt: { gt: new Date() } };
  // Checked first, so that only someone with a real link can make the server hash a password.
  const link = await prisma.passwordResetToken.findFirst({ where, include: { user: { select: { id: true, email: true } } } });
  if (!link) throw invalidLink();
  const { id: userId, email } = link.user;
  const problem = await newPasswordProblem(password, email);
  if (problem) throw new RequestError(400, problem);
  const passwordHash = await hashPassword(password);

  await prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user || user.deletedAt || user.role === Role.ADMIN) throw invalidLink();
    if ((await tx.passwordResetToken.deleteMany({ where: { ...where, expiresAt: { gt: new Date() } } })).count !== 1) throw invalidLink();
    await setPassword(tx, userId, passwordHash, "PASSWORD_RESET");
  });
  // Someone who forgot their password has often just used up the login attempts.
  await Promise.all([forgetUses(LIMITS.loginPerAccountAndAddress, JSON.stringify([email, clientAddress])), forgetUses(LIMITS.loginPerAccount, email)]);
  notifyChanged(email, userId, true);
}

/** Changes the password of a signed-in user, ends all sessions and returns a new one for this browser. */
export async function changePassword(
  { userId, email, role }: Pick<SessionUser, "userId" | "email" | "role">, current: string, next: string, device: string,
): Promise<string> {
  // Cheap checks before anything is counted or hashed.
  const simple = passwordProblem(next, email);
  if (simple) throw new RequestError(400, simple);
  const attempts = await countUse(LIMITS.passwordCheck, userId);
  if (!attempts.allowed) throw tooManyAttempts(attempts.retryAfter);
  const { password: oldHash } = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { password: true } });
  // Not 401: the user is signed in, they only mistyped.
  if (!(await verifyPassword(current, oldHash))) throw new RequestError(400, "Your current password is wrong");
  await resetUses(attempts);
  if (current === next) throw new RequestError(400, "The new password must be different");
  const problem = await newPasswordProblem(next, email);
  if (problem) throw new RequestError(400, problem);
  const passwordHash = await hashPassword(next);

  const session = await prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user || user.deletedAt || user.password !== oldHash) throw new RequestError(409, "Your account changed meanwhile. Please try again.");
    await setPassword(tx, userId, passwordHash, "PASSWORD_CHANGED");
    return insertSession(tx, userId, device);
  });
  notifyChanged(email, userId, role !== Role.ADMIN);
  return session;
}

async function setPassword(tx: Prisma.TransactionClient, userId: string, password: string, action: string) {
  await tx.user.update({ where: { id: userId }, data: { password } });
  await tx.session.deleteMany({ where: { userId } });
  await tx.passwordResetToken.deleteMany({ where: { userId } });
  await auditLog(action, "User", userId, userId, undefined, tx);
}

/** Tells the owner, in case it wasn't them. The change stands even if this email fails. */
function notifyChanged(email: string, userId: string, canReset: boolean) {
  void emailSender.send({ to: email, template: "passwordChanged", idempotencyKey: `password-changed/${userId}/${randomBytes(8).toString("hex")}`,
    data: { resetUrl: canReset ? forgotUrl : null } });
}
