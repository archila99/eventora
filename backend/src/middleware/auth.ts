import type { Request, Response, NextFunction } from "express";
import { asyncHandler } from "../lib/asyncHandler.js";
import type { Actor } from "../lib/policy.js";
import { sessionToken } from "../lib/sessionCookie.js";
import { findSession, type SessionUser } from "../services/sessionService.js";

export type AuthRequest = Request & { user?: SessionUser };

/**
 * Requires a live session. A database failure is passed on as an error rather than answered with
 * 401, which would make the browser treat a signed-in user as signed out.
 */
export const authMiddleware = asyncHandler(async (req: AuthRequest, res, next) => {
  const token = sessionToken(req);
  const user = token ? await findSession(token) : null;
  // The cookie is left alone: a slow reply could otherwise delete one set by a newer sign-in.
  if (!user) return res.status(401).json({ error: "Please log in" });
  req.user = user;
  next();
});

/** For public pages that show more to some people: knows who is asking, if anyone. */
export const optionalAuth = asyncHandler(async (req: AuthRequest, _res, next) => {
  const token = sessionToken(req);
  req.user = (token && (await findSession(token))) || undefined;
  next();
});

/** The signed-in person as the policy functions see them. */
export const viewer = ({ user }: AuthRequest): Actor | null =>
  user ? { id: user.userId, role: user.role, active: true, verified: !!user.emailVerifiedAt } : null;

/** Use after authMiddleware. Returns 403 with VERIFICATION_REQUIRED if user has not verified email. */
export function requireEmailVerified(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: "Unauthorized" });
  if (!req.user.emailVerifiedAt) {
    return res.status(403).json({
      error: "Email verification required",
      code: "VERIFICATION_REQUIRED",
    });
  }
  next();
}

export function requireRole(...roles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: "Unauthorized" });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Forbidden: insufficient role" });
    }
    next();
  };
}
