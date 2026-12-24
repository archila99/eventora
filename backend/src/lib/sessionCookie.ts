import type { Request, Response } from "express";
import { config } from "../config/env.js";
import { SESSION_LIMITS } from "../services/sessionService.js";

// Browsers accept a __Host- cookie only over HTTPS and only from this exact host.
// Development uses HTTP, where that prefix is not allowed.
export const SESSION_COOKIE = config.isProduction ? "__Host-session" : "eventora_session";

const options = { httpOnly: true, secure: config.isProduction, sameSite: "lax", path: "/" } as const;

export function sessionToken(req: Request): string | undefined {
  const value: unknown = req.cookies?.[SESSION_COOKIE];
  return typeof value === "string" && value ? value : undefined;
}

/** The server decides when a session ends; the browser only needs to keep the cookie long enough. */
export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, { ...options, maxAge: SESSION_LIMITS.standard.max });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, options);
}
