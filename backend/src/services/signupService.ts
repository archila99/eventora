import { randomBytes, randomInt } from "crypto";
import { Prisma } from "@prisma/client";
import { config } from "../config/env.js";
import { emailSender } from "../email/index.js";
import { auditLog } from "../lib/audit.js";
import { authHmac, sameHash } from "../lib/authHmac.js";
import { requireHuman } from "../lib/botCheck.js";
import { RequestError } from "../lib/requestError.js";
import { newPasswordProblem } from "../lib/breachCheck.js";
import { hashPassword, passwordProblem } from "../lib/password.js";
import { prisma, utc } from "../lib/prisma.js";
import { hashSessionToken, insertSession } from "./sessionService.js";
import { countUse, enforce, LIMITS } from "./throttleService.js";
import { createVerifiedUser } from "./userService.js";

const MINUTE = 60_000;
export const CODE_MINUTES = 10;
export const MAX_ATTEMPTS = 5;
export const MAX_CODES = 3;
export const RESEND_COOLDOWN_MS = MINUTE;
/** After this the sign-up is deleted, together with its password hash. */
export const CHALLENGE_LIFETIME_MS = 60 * MINUTE;

/** What the page needs to show. It never says whether the address already has an account. */
export type PendingSignup = { email: string; expiresInSeconds: number; resendInSeconds: number; canResend: boolean };
type Challenge = Prisma.SignupChallengeGetPayload<object>;

const codeHash = (id: string, code: string) => authHmac("signup-code", id, code);
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
const bySecret = (secret: string) => ({ secretHash: hashSessionToken(secret), createdAt: { gt: new Date(Date.now() - CHALLENGE_LIFETIME_MS) } });

function describe(c: Challenge): PendingSignup {
  const seconds = (until: number) => Math.max(0, Math.ceil((until - Date.now()) / 1000));
  return {
    email: c.email,
    expiresInSeconds: seconds(c.codeExpiresAt.getTime()),
    resendInSeconds: seconds(c.codeSentAt.getTime() + RESEND_COOLDOWN_MS),
    canResend: c.codesSent < MAX_CODES,
  };
}

/** Keeps part of the provider's daily quota free, so sign-ups can't stop password resets. */
async function reserveEmail() {
  const { allowed, retryAfter } = await countUse({ name: "signup-emails", max: config.signupEmailsPerDay, windowMs: 24 * 60 * MINUTE }, "all");
  if (!allowed) throw new RequestError(503, "Sign-up is temporarily unavailable. Please try again tomorrow.", retryAfter);
}

/** Runs after the challenge is committed. An address that already has an account gets no code. */
async function deliver(challenge: Challenge, code: string): Promise<boolean> {
  const taken = await prisma.user.findUnique({ where: { email: challenge.email }, select: { id: true } });
  const envelope = { to: challenge.email, idempotencyKey: `signup/${challenge.id}/${challenge.codesSent}` };
  const result = taken
    ? await emailSender.send({ ...envelope, template: "existingAccount",
        data: { loginUrl: `${config.frontendOrigin}/login`, resetUrl: `${config.frontendOrigin}/forgot-password` } })
    : await emailSender.send({ ...envelope, template: "verificationCode", data: { code, minutes: CODE_MINUTES } });
  if (!result.ok) {
    // Nothing arrived, so don't make the user wait before trying again.
    await prisma.signupChallenge.updateMany({ where: { id: challenge.id, codeHash: challenge.codeHash }, data: { codeSentAt: new Date(0) } });
  }
  return result.ok;
}

/**
 * Starts a sign-up that only the browser holding `secret` can finish. Every sign-up is separate:
 * someone else registering the same address cannot change this one's password, name or role.
 */
export async function startSignup(
  input: { email: string; password: string; name: string; role: string }, clientAddress: string, previousSecret?: string, botToken?: string,
): Promise<{ secret: string; emailSent: boolean }> {
  const simple = passwordProblem(input.password, input.email);
  if (simple) throw new RequestError(400, simple);
  // Limits come before the expensive work: asking another service, hashing and sending.
  await enforce(LIMITS.signupPerAddressHour, clientAddress);
  // Before the limits per email address, so that a robot can't use up somebody else's.
  await requireHuman(botToken, "register");
  await enforce(LIMITS.signupPerEmailHour, input.email);
  await enforce(LIMITS.signupPerEmailDay, input.email);
  const problem = await newPasswordProblem(input.password, input.email);
  if (problem) throw new RequestError(400, problem);
  await reserveEmail();

  const passwordHash = await hashPassword(input.password);
  const id = randomBytes(16).toString("hex");
  const secret = randomBytes(32).toString("base64url");
  const code = newCode();
  const now = new Date();
  const [challenge] = await prisma.$transaction([
    prisma.signupChallenge.create({ data: {
      id, secretHash: hashSessionToken(secret), email: input.email, passwordHash, name: input.name, role: input.role,
      codeHash: codeHash(id, code), codeSentAt: now, codeExpiresAt: new Date(now.getTime() + CODE_MINUTES * MINUTE), createdAt: now,
    } }),
    ...(previousSecret ? [prisma.signupChallenge.deleteMany({ where: { secretHash: hashSessionToken(previousSecret) } })] : []),
  ]);
  return { secret, emailSent: await deliver(challenge, code) };
}

export async function findSignup(secret: string): Promise<PendingSignup | null> {
  const challenge = await prisma.signupChallenge.findFirst({ where: bySecret(secret) });
  return challenge && describe(challenge);
}

/**
 * Needs no new bot check: the secret exists only in a browser that passed one, and allows three codes in all.
 * Replaces the code, so older codes stop working, and allows five new attempts.
 */
export async function resendCode(secret: string): Promise<{ emailSent: boolean }> {
  const current = await prisma.signupChallenge.findFirst({ where: bySecret(secret) });
  if (!current) throw new RequestError(410, "This sign-up has expired. Please register again.");
  const wait = describe(current);
  if (!wait.canResend) throw new RequestError(429, "No more codes can be sent. Please register again.");
  if (wait.resendInSeconds) throw new RequestError(429, "Please wait before asking for another code.", wait.resendInSeconds);
  await reserveEmail();

  const code = newCode();
  const now = new Date();
  // Repeats the rules above, so that of several simultaneous requests only one sends an email.
  const claimed = await prisma.signupChallenge.updateMany({
    where: { id: current.id, codeHash: current.codeHash, codesSent: current.codesSent },
    data: { codeHash: codeHash(current.id, code), codesSent: { increment: 1 }, attempts: 0, codeSentAt: now, codeExpiresAt: new Date(now.getTime() + CODE_MINUTES * MINUTE) },
  });
  if (claimed.count !== 1) throw new RequestError(429, "Please wait before asking for another code.", RESEND_COOLDOWN_MS / 1000);
  const challenge = await prisma.signupChallenge.findUnique({ where: { id: current.id } });
  // Finished in another tab meanwhile.
  if (!challenge) throw new RequestError(410, "This sign-up has expired. Please register again.");
  return { emailSent: await deliver(challenge, code) };
}

/** Creates the account and its first session, and deletes the sign-up, or does none of these. */
export async function verifySignup(secret: string, code: string, device: string): Promise<{ sessionToken: string }> {
  const now = new Date();
  // The attempt is counted and committed before the code is compared, so parallel guesses can't
  // exceed the limit and no later failure can give an attempt back.
  const [challenge] = await prisma.$queryRaw<Array<Challenge>>`
    UPDATE "SignupChallenge" SET attempts = attempts + 1
    WHERE "secretHash" = ${hashSessionToken(secret)} AND attempts < ${MAX_ATTEMPTS} AND "codeExpiresAt" > ${utc(now)}
    RETURNING *`;
  if (!challenge) {
    const existing = await prisma.signupChallenge.findFirst({ where: bySecret(secret) });
    if (!existing) throw new RequestError(410, "This sign-up has expired. Please register again.");
    throw new RequestError(400, existing.attempts >= MAX_ATTEMPTS
      ? "Too many wrong codes. Please ask for a new one." : "This code has expired. Please ask for a new one.");
  }
  if (!sameHash(codeHash(challenge.id, code), challenge.codeHash)) {
    const left = MAX_ATTEMPTS - challenge.attempts;
    throw new RequestError(400, left ? `Wrong code. ${left} ${left === 1 ? "attempt" : "attempts"} left.` : "Too many wrong codes. Please ask for a new one.");
  }
  try {
    return await prisma.$transaction(async (tx) => {
      // Single use, and only while the code that was compared is still the current one.
      const used = await tx.signupChallenge.deleteMany({ where: { id: challenge.id, codeHash: challenge.codeHash } });
      if (used.count !== 1) throw new RequestError(400, "This code was already used or replaced.");
      const user = await createVerifiedUser(tx, challenge);
      await auditLog("ACCOUNT_CREATED", "User", user.id, user.id, undefined, tx);
      return { sessionToken: await insertSession(tx, user.id, device) };
    });
  } catch (error) {
    // Another sign-up for this address finished first. The right code proves the user owns it.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new RequestError(409, "This email address already has an account. Please log in.");
    }
    throw error;
  }
}
