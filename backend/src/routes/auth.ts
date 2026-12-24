import { asyncHandler } from "../lib/asyncHandler.js";
import express, { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authMiddleware, type AuthRequest } from "../middleware/auth.js";
import { emailAddress } from "../lib/emailAddress.js";
import { clientAddress } from "../lib/clientAddress.js";
import { clearSessionCookie, clearSignupCookie, sessionToken, setSessionCookie, setSignupCookie, signupSecret } from "../lib/sessionCookie.js";
import { createSession, endSession } from "../services/sessionService.js";
import { findSignup, resendCode, startSignup, verifySignup } from "../services/signupService.js";

/** Always a new token, never one the browser already held. Returns false if the account can't sign in. */
async function signIn(req: express.Request, res: express.Response, userId: string, checkedPassword?: string) {
  const previous = sessionToken(req);
  const token = await createSession(userId, checkedPassword);
  if (!token) return false;
  if (previous) await endSession(previous);
  setSessionCookie(res, token);
  return true;
}

const registerSchema = z.object({
  email: emailAddress,
  password: z.string().min(6),
  name: z.string().trim().min(1).max(100),
  role: z.enum(["USER", "ARTIST"]),
});

const verifySchema = z.object({
  // Codes are often pasted with spaces.
  code: z.string().max(20).transform((s) => s.replace(/\s/g, "")).refine((s) => /^\d{6}$/.test(s)),
});

const loginSchema = z.object({
  email: emailAddress,
  password: z.string(),
});

export const authRouter = Router();

authRouter.post("/logout", asyncHandler(async (req, res) => {
  const token = sessionToken(req);
  // End the session first: if that fails, the browser keeps its cookie and the user can try again.
  if (token) await endSession(token);
  clearSessionCookie(res);
  return res.json({ ok: true });
}));

// The replies below are the same whether or not the address already has an account.
authRouter.post("/register", asyncHandler(async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { secret, emailSent } = await startSignup(parsed.data, clientAddress(req), signupSecret(req));
  setSignupCookie(res, secret);
  return res.status(201).json({ emailSent, pending: await findSignup(secret) });
}));

/** The sign-up this browser started, so that reloading the page does not lose it. */
authRouter.get("/register", asyncHandler(async (req, res) => {
  const secret = signupSecret(req);
  return res.json({ pending: secret ? await findSignup(secret) : null });
}));

authRouter.post("/register/resend", asyncHandler(async (req, res) => {
  const secret = signupSecret(req) ?? "";
  const { emailSent } = await resendCode(secret);
  return res.json({ emailSent, pending: await findSignup(secret) });
}));

authRouter.post("/register/verify", asyncHandler(async (req, res) => {
  const parsed = verifySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter the 6-digit code" });
  const { sessionToken: token } = await verifySignup(signupSecret(req) ?? "", parsed.data.code);
  const previous = sessionToken(req);
  if (previous) await endSession(previous);
  clearSignupCookie(res);
  setSessionCookie(res, token);
  return res.status(201).json({ ok: true });
}));

authRouter.post("/login", asyncHandler(async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
    const { email, password } = parsed.data;
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || user.deletedAt) return res.status(401).json({ error: "Invalid credentials" });
    const ok = await bcrypt.compare(password, user.password);
    if (!ok) return res.status(401).json({ error: "Invalid credentials" });
    if (!(await signIn(req, res, user.id, user.password))) return res.status(401).json({ error: "Invalid credentials" });
    return res.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
      },
    });
  } catch (e) {
    console.error("[login] error:", e instanceof Error ? e.message : e);
    next(e);
  }
}));

authRouter.get("/me", authMiddleware, (req: AuthRequest, res) => {
  const { userId, email, name, role, createdAt, emailVerifiedAt } = req.user!;
  return res.json({ id: userId, email, name, role, createdAt, emailVerifiedAt });
});
