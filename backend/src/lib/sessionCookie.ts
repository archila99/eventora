import type { Request, Response } from "express";
import { config } from "../config/env.js";
import { CHALLENGE_LIFETIME_MS } from "../services/signupService.js";
import { SESSION_LIMITS } from "../services/sessionService.js";

// Browsers accept a __Host- cookie only over HTTPS and only from this exact host.
// Development uses HTTP, where that prefix is not allowed.
export const SESSION_COOKIE = config.isProduction ? "__Host-session" : "eventora_session";

/** Lets only the browser that started a sign-up finish it. */
export const SIGNUP_COOKIE = config.isProduction ? "__Host-signup" : "eventora_signup";

const options = { httpOnly: true, secure: config.isProduction, sameSite: "lax", path: "/" } as const;

function read(req: Request, name: string): string | undefined {
  const value: unknown = req.cookies?.[name];
  return typeof value === "string" && value ? value : undefined;
}

export const sessionToken = (req: Request) => read(req, SESSION_COOKIE);
export const signupSecret = (req: Request) => read(req, SIGNUP_COOKIE);

/** The server decides when a session ends; the browser only needs to keep the cookie long enough. */
export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, { ...options, maxAge: SESSION_LIMITS.standard.max });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, options);
}

export function setSignupCookie(res: Response, secret: string): void {
  res.cookie(SIGNUP_COOKIE, secret, { ...options, maxAge: CHALLENGE_LIFETIME_MS });
}

export function clearSignupCookie(res: Response): void {
  res.clearCookie(SIGNUP_COOKIE, options);
}
