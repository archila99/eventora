import { asyncHandler } from "../lib/asyncHandler.js";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { problem } from "../lib/validation.js";
import { authMiddleware, requireRole, type AuthRequest } from "../middleware/auth.js";
import { Role } from "../types.js";
import { createTimeSlot, updateTimeSlot } from "../services/venueService.js";

const createSchema = z.object({
  name: z.string().min(1),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
});
const updateSchema = createSchema.partial().extend({ isActive: z.boolean().optional() });

export const timeSlotsRouter = Router();

timeSlotsRouter.get("/", asyncHandler(async (_req, res) => {
  const list = await prisma.timeSlot.findMany({
    where: { isActive: true },
    orderBy: { startTime: "asc" },
  });
  return res.json(list);
}));

timeSlotsRouter.get("/all", authMiddleware, requireRole(Role.ADMIN), asyncHandler(async (_req, res) => {
  const list = await prisma.timeSlot.findMany({ orderBy: { startTime: "asc" } });
  return res.json(list);
}));

timeSlotsRouter.get("/:id", asyncHandler(async (req, res) => {
  const slot = await prisma.timeSlot.findUnique({ where: { id: req.params.id } });
  if (!slot) return res.status(404).json({ error: "Time slot not found" });
  return res.json(slot);
}));

const admin = [authMiddleware, requireRole(Role.ADMIN)];

timeSlotsRouter.post("/", admin, asyncHandler(async (req: AuthRequest, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  return res.status(201).json(await createTimeSlot(req.user!.userId, parsed.data));
}));

timeSlotsRouter.patch("/:id", admin, asyncHandler(async (req: AuthRequest, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  return res.json(await updateTimeSlot(req.user!.userId, req.params.id, parsed.data));
}));

/** Deactivates it. The record stays, because events refer to it. */
timeSlotsRouter.delete("/:id", admin, asyncHandler(async (req: AuthRequest, res) => {
  await updateTimeSlot(req.user!.userId, req.params.id, { isActive: false });
  return res.status(204).send();
}));
