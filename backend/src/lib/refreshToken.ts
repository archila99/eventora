import { createHmac, randomBytes } from "crypto";
import type { Response } from "express";
import { config } from "../config/env.js";

export const REFRESH_COOKIE_NAME = "refreshToken";

/** Cookie path so the browser only sends it to API routes. */
export const REFRESH_COOKIE_PATH = "/api";

export function hashRefreshToken(rawToken: string): string {
  return createHmac("sha256", config.refreshTokenSecret).update(rawToken).digest("hex");
}

export function generateRefreshTokenRaw(): string {
  return randomBytes(48).toString("base64url");
}

export function refreshCookieOptions(): {
  httpOnly: boolean;
  secure: boolean;
  sameSite: "lax" | "none";
  path: string;
  maxAge: number;
} {
  const isProd = config.isProduction;
  return {
    httpOnly: true,
    // SameSite=None allows a frontend on another site, and browsers then require Secure.
    secure: isProd,
    sameSite: isProd ? "none" : "lax",
    path: REFRESH_COOKIE_PATH,
    // Express expects maxAge in milliseconds.
    maxAge: config.refreshTokenTtlMs,
  };
}

export function setRefreshTokenCookie(res: Response, rawToken: string): void {
  res.cookie(REFRESH_COOKIE_NAME, rawToken, refreshCookieOptions());
}

export function clearRefreshTokenCookie(res: Response): void {
  const isProd = config.isProduction;
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? "none" : "lax",
    path: REFRESH_COOKIE_PATH,
  });
}
