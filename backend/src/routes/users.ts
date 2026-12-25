import { asyncHandler } from "../lib/asyncHandler.js";
import { Router } from "express";
import { z } from "zod";
import { problem } from "../lib/validation.js";
import { authMiddleware, requireRole } from "../middleware/auth.js";
import { Role } from "../types.js";
import { prisma } from "../lib/prisma.js";

export const usersRouter = Router();

const querySchema = z.object({ status: z.enum(["active", "deactivated", "all"]).default("active") });

/** Accounts for administrators. Selects its columns, so that no password hash can end up in the reply. */
usersRouter.get("/", authMiddleware, requireRole(Role.ADMIN), asyncHandler(async (req, res) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  const { status } = parsed.data;
  const list = await prisma.user.findMany({
    where: status === "all" ? {} : { deletedAt: status === "active" ? null : { not: null } },
    select: { id: true, email: true, name: true, role: true, createdAt: true, emailVerifiedAt: true, deletedAt: true },
    orderBy: { createdAt: "desc" },
  });
  return res.json(list.map(({ deletedAt, ...user }) => ({ ...user, deactivatedAt: deletedAt })));
}));
