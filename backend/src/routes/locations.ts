import { asyncHandler } from "../lib/asyncHandler.js";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { characters, problem } from "../lib/validation.js";
import { MAX_NAME, MAX_VENUE_CAPACITY } from "../constants.js";
import { authMiddleware, optionalAuth, requireRole, type AuthRequest } from "../middleware/auth.js";
import { Role } from "../types.js";
import { createLocation, updateLocation } from "../services/venueService.js";

const createSchema = z.object({ name: z.string().trim().check(characters(1, MAX_NAME)), maxCapacity: z.number().positive().max(MAX_VENUE_CAPACITY).int() });
const updateSchema = createSchema.partial().extend({ isActive: z.boolean().optional() });

export const locationsRouter = Router();

locationsRouter.get("/", asyncHandler(async (_req, res) => {
  const list = await prisma.location.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
  });
  return res.json(list);
}));

locationsRouter.get("/all", authMiddleware, requireRole(Role.ADMIN), asyncHandler(async (_req, res) => {
  const list = await prisma.location.findMany({ orderBy: { name: "asc" } });
  return res.json(list);
}));

/** One that is no longer offered is only for administrators. */
locationsRouter.get("/:id", optionalAuth, asyncHandler(async (req: AuthRequest, res) => {
  const loc = await prisma.location.findUnique({ where: { id: req.params.id } });
  if (!loc || !loc.isActive && req.user?.role !== Role.ADMIN) return res.status(404).json({ error: "Location not found" });
  return res.json(loc);
}));

const admin = [authMiddleware, requireRole(Role.ADMIN)];

locationsRouter.post("/", admin, asyncHandler(async (req: AuthRequest, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  return res.status(201).json(await createLocation(req.user!.userId, parsed.data));
}));

locationsRouter.patch("/:id", admin, asyncHandler(async (req: AuthRequest, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  return res.json(await updateLocation(req.user!.userId, req.params.id, parsed.data));
}));

/** Deactivates it. The record stays, because events refer to it. */
locationsRouter.delete("/:id", admin, asyncHandler(async (req: AuthRequest, res) => {
  await updateLocation(req.user!.userId, req.params.id, { isActive: false });
  return res.status(204).send();
}));
