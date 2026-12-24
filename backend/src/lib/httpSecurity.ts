import type { NextFunction, Request, Response } from "express";
import { config } from "../config/env.js";

const CONTENT_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // Radix menus insert a <style> element, and the page loads its fonts from Google.
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Content-Security-Policy", CONTENT_POLICY);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (config.isProduction) res.setHeader("Strict-Transport-Security", "max-age=31536000");
  next();
}

/** API responses can hold personal data, so neither browsers nor proxies may keep them. */
export function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** A request refused before it reaches a route. The message is always safe to show. */
export class RequestError extends Error {
  constructor(public status: number, message: string, public retryAfterSeconds?: number) { super(message); }
}

/** PostgreSQL cannot store NUL characters, so refuse them instead of failing at the database. */
export function rejectNulInJson(_key: string, value: unknown): unknown {
  if (typeof value === "string" && value.includes("\0")) throw new SyntaxError("NUL character");
  return value;
}

export function rejectNulInUrl(req: Request, _res: Response, next: NextFunction) {
  next(req.url.includes("%00") ? new RequestError(400, "Invalid request") : undefined);
}

const READ_ONLY = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Browsers attach the session cookie to requests made by other websites too, so every change must
 * come from our own origin. The body must be JSON, which an HTML form on another site cannot send.
 */
export function requireOwnOrigin(req: Request, _res: Response, next: NextFunction) {
  if (READ_ONLY.has(req.method)) return next();
  if (req.headers.origin !== config.frontendOrigin) return next(new RequestError(403, "Origin not allowed"));
  const hasBody = req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0;
  if (hasBody && !req.is("application/json")) return next(new RequestError(415, CLIENT_ERRORS[415]));
  next();
}

const CLIENT_ERRORS: Record<number, string> = {
  400: "Invalid request",
  413: "Request is too large",
  415: "Unsupported request format",
};

/**
 * Turns errors raised by Express and its body parser into a client response. Their own
 * messages can quote the request body, which may hold a password, so they are never used.
 */
export function clientError(err: unknown): { status: number; message: string } | undefined {
  if (err instanceof RequestError) return { status: err.status, message: err.message };
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status !== "number" || status < 400 || status > 499) return undefined;
  return { status, message: CLIENT_ERRORS[status] ?? CLIENT_ERRORS[400] };
}
