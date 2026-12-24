import { asyncHandler } from "../lib/asyncHandler.js";
import express, { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authMiddleware, type AuthRequest } from "../middleware/auth.js";
import { emailAddress } from "../lib/emailAddress.js";
import { clearSessionCookie, sessionToken, setSessionCookie } from "../lib/sessionCookie.js";
import { startSignupSession, verifySignupSession } from "../services/authService.js";
import { createSession, endSession } from "../services/sessionService.js";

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
  name: z.string().min(1),
  role: z.enum(["USER", "ARTIST"]),
});

const otpVerifySchema = z.object({
  sessionId: z.string().min(1),
  code: z
    .string()
    .transform((s) => s.trim().replace(/\D/g, "").slice(0, 6))
    .refine((s) => s.length === 6, "Code must be 6 digits"),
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

// --- SIGNUP: create pending verification session only (no User row) ---
authRouter.post("/register", asyncHandler(async (req, res, next) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.flatten() });
    }
    const { email, password, name, role } = parsed.data;

    const result = await startSignupSession({ email, password, name, role });
    if (!result.ok && result.reason === "EMAIL_TAKEN") return res.status(409).json({ error: "Email already registered" });
    if (!result.ok) return res.status(400).json({ error: "Could not start signup session" });
    return res.status(201).json({ message: "OTP generated", sessionId: result.sessionId, otpPreview: result.otpPreview, expiresInMinutes: 5 });
  } catch (e) {
    console.error("[register] error:", e instanceof Error ? e.message : e);
    next(e);
  }
}));

// --- VERIFY OTP: create final User + sign in ---
authRouter.post("/verify-otp", asyncHandler(async (req, res, next) => {
  try {
    const parsed = otpVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.errors[0]?.message ?? "Invalid input" });
    }
    const { sessionId, code } = parsed.data;

    const result = await verifySignupSession({ sessionId, code });
    if (!result.ok) {
      const msg =
        result.reason === "EXPIRED"
          ? "OTP expired. Please sign up again to generate a new one."
          : result.reason === "MISMATCH"
            ? "Code does not match. Please check and try again."
            : "OTP could not be verified.";
      return res.status(400).json({ error: msg });
    }

    if (!(await signIn(req, res, result.user.id))) return res.status(401).json({ error: "Please log in" });
    return res.status(201).json({
      success: true,
      user: {
        id: result.user.id,
        email: result.user.email,
        role: result.user.role,
        emailVerifiedAt: result.user.emailVerifiedAt?.toISOString() ?? null,
      },
    });
  } catch (e) {
    console.error("[verify-otp] error:", e instanceof Error ? e.message : e);
    next(e);
  }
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
