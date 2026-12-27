import { asyncHandler } from "../lib/asyncHandler.js";
import { Router, type Request } from "express";
import { z } from "zod";
import { authMiddleware, type AuthRequest } from "../middleware/auth.js";
import { emailAddress } from "../lib/emailAddress.js";
import { MAX_BOT_TOKEN } from "../lib/botCheck.js";
import { characters } from "../lib/validation.js";
import { clientAddress } from "../lib/clientAddress.js";
import { deviceName } from "../lib/deviceName.js";
import { clearSessionCookie, clearSignupCookie, sessionToken, setSessionCookie, setSignupCookie, signupSecret } from "../lib/sessionCookie.js";
import { login } from "../services/loginService.js";
import { changePassword, requestPasswordReset, resetPassword } from "../services/passwordService.js";
import { endAllSessions, endOwnSession, endSession, listSessions, logOut } from "../services/sessionService.js";
import { findSignup, resendCode, startSignup, verifySignup } from "../services/signupService.js";

// The real rules are in passwordProblem; this only refuses absurd sizes early.
const newPassword = z.string().check(characters(0, 1000));

const botToken = z.string().check(characters(0, MAX_BOT_TOKEN)).optional();

const registerSchema = z.object({
  botToken,
  email: emailAddress,
  password: newPassword,
  name: z.string().trim().check(characters(1, 100)),
  role: z.enum(["USER", "ARTIST"]),
  // Only `true` counts. Nothing is stored: no account can exist without both, and no date of birth is asked for.
  isAdult: z.literal(true),
  acceptsTerms: z.literal(true),
});
const CONFIRMATIONS = new Set<PropertyKey>(["isAdult", "acceptsTerms"]);

const verifySchema = z.object({
  // Codes are often pasted with spaces.
  code: z.string().check(characters(0, 20)).transform((s) => s.replace(/\s/g, "")).refine((s) => /^\d{6}$/.test(s)),
});

const loginSchema = z.object({
  email: emailAddress,
  password: z.string().check(characters(0, 1000)),
});

const device = (req: Request) => deviceName(req.headers["user-agent"]);

export const authRouter = Router();

authRouter.post("/logout", asyncHandler(async (req, res) => {
  const token = sessionToken(req);
  // End the session first: if that fails, the browser keeps its cookie and the user can try again.
  if (token) await logOut(token);
  clearSessionCookie(res);
  return res.json({ ok: true });
}));

// The replies below are the same whether or not the address already has an account.
authRouter.post("/register", asyncHandler(async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (parsed.error?.issues.some((issue) => CONFIRMATIONS.has(issue.path[0]))) {
    return res.status(400).json({ error: "Confirm that you are 18 or over and that you accept the terms of use.", code: "CONFIRMATION_REQUIRED" });
  }
  if (!parsed.success) return res.status(400).json({ error: z.flattenError(parsed.error) });
  const { secret, emailSent } = await startSignup(parsed.data, clientAddress(req), signupSecret(req), parsed.data.botToken);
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
  const { sessionToken: token } = await verifySignup(signupSecret(req) ?? "", parsed.data.code, device(req));
  const previous = sessionToken(req);
  if (previous) await endSession(previous);
  clearSignupCookie(res);
  setSessionCookie(res, token);
  return res.status(201).json({ ok: true });
}));

authRouter.post("/login", asyncHandler(async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter a valid email address and password" });
  const result = await login(parsed.data.email, parsed.data.password, clientAddress(req), device(req));
  if (!result) return res.status(401).json({ error: "Invalid credentials" });
  const { token, user } = result;
  // Always a new token, never one the browser already held.
  const previous = sessionToken(req);
  if (previous) await endSession(previous);
  setSessionCookie(res, token);
  return res.json({ user: { id: user.id, email: user.email, name: user.name, role: user.role, emailVerifiedAt: user.emailVerifiedAt } });
}));

authRouter.post("/password/forgot", asyncHandler(async (req, res) => {
  const parsed = z.object({ email: emailAddress, botToken }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter a valid email address" });
  await requestPasswordReset(parsed.data.email, clientAddress(req), parsed.data.botToken);
  return res.status(202).json({ ok: true });
}));

authRouter.post("/password/reset", asyncHandler(async (req, res) => {
  const parsed = z.object({ token: z.string().check(characters(1, 200)), password: newPassword }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid request" });
  await resetPassword(parsed.data.token, parsed.data.password, clientAddress(req));
  return res.json({ ok: true });
}));

authRouter.post("/password/change", authMiddleware, asyncHandler(async (req: AuthRequest, res) => {
  const parsed = z.object({ currentPassword: z.string().check(characters(0, 1000)), newPassword }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid request" });
  setSessionCookie(res, await changePassword(req.user!, parsed.data.currentPassword, parsed.data.newPassword, device(req)));
  return res.json({ ok: true });
}));

authRouter.get("/sessions", authMiddleware, asyncHandler(async (req: AuthRequest, res) => {
  return res.json(await listSessions(req.user!));
}));

authRouter.delete("/sessions/:id", authMiddleware, asyncHandler(async (req: AuthRequest, res) => {
  if (!(await endOwnSession(req.user!.userId, req.params.id))) return res.status(404).json({ error: "This session has already ended" });
  if (req.params.id === req.user!.sessionId) clearSessionCookie(res);
  return res.json({ ok: true });
}));

authRouter.post("/logout-everywhere", authMiddleware, asyncHandler(async (req: AuthRequest, res) => {
  await endAllSessions(req.user!.userId);
  clearSessionCookie(res);
  return res.json({ ok: true });
}));

authRouter.get("/me", authMiddleware, (req: AuthRequest, res) => {
  const { userId, email, name, role, createdAt, emailVerifiedAt } = req.user!;
  return res.json({ id: userId, email, name, role, createdAt, emailVerifiedAt });
});
