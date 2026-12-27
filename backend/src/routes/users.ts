import { asyncHandler } from "../lib/asyncHandler.js";
import type { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { RECORDS_PER_PAGE } from "../constants.js";
import { beyond, paging, sameList, toPage } from "../lib/paging.js";
import { matching, privateSearch, searchWords } from "../lib/search.js";
import { problem } from "../lib/validation.js";
import { authMiddleware, requireRole } from "../middleware/auth.js";
import { Role } from "../types.js";
import { prisma } from "../lib/prisma.js";

export const usersRouter = Router();

const querySchema = z.object({ status: z.enum(["active", "deactivated", "all"]).default("active"), search: searchWords, ...paging(RECORDS_PER_PAGE) });

/** Accounts for administrators. Selects its columns, so that no password hash can end up in the reply. */
usersRouter.get("/", authMiddleware, requireRole(Role.ADMIN), asyncHandler(async (req, res) => {
  const parsed = querySchema.safeParse({ ...req.query, search: privateSearch(req) });
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  const { status, search, limit, cursor } = parsed.data;
  const of = sameList({ status: status === "active" ? undefined : status, search }, cursor);
  const where = { ...(status !== "all" && { deletedAt: status === "active" ? null : { not: null } }), ...matching(search, (text, id): Prisma.UserWhereInput[] => [{ name: text }, { email: text }, { id }]) };
  const list = await prisma.user.findMany({
    where: beyond(where, "createdAt", "desc", cursor),
    select: { id: true, email: true, name: true, role: true, createdAt: true, emailVerifiedAt: true, deletedAt: true, closureDueAt: true, anonymisedAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1,
  });
  return res.json(toPage(list, limit, (u) => u.createdAt, ({ deletedAt, ...user }) => ({ ...user, deactivatedAt: deletedAt }), of));
}));
