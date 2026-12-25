import { asyncHandler } from "../lib/asyncHandler.js";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { characters, problem } from "../lib/validation.js";
import { MAX_NAME } from "../constants.js";
import { CLOCK_TIME, isCalendarDate } from "../lib/eventTime.js";
import { authMiddleware, optionalAuth, requireRole, type AuthRequest } from "../middleware/auth.js";
import { Role } from "../types.js";
import { slotsFor } from "../services/eventService.js";
import { createTimeSlot, updateTimeSlot } from "../services/venueService.js";

const time = z.string().regex(CLOCK_TIME, "Use a time from 00:00 to 23:59");
const createSchema = z.object({
  name: z.string().trim().check(characters(1, MAX_NAME)),
  startTime: time,
  endTime: time,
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

const availableSchema = z.object({ locationId: z.string().check(characters(1, 100)), date: z.string().refine(isCalendarDate, "This date does not exist. Use YYYY-MM-DD.") });

/** For the form that creates an event. */
timeSlotsRouter.get("/available", authMiddleware, requireRole(Role.ARTIST), asyncHandler(async (req: AuthRequest, res) => {
  const parsed = availableSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  return res.json(await slotsFor(req.user!.userId, parsed.data.locationId, parsed.data.date));
}));

/** One that is no longer offered is only for administrators. */
timeSlotsRouter.get("/:id", optionalAuth, asyncHandler(async (req: AuthRequest, res) => {
  const slot = await prisma.timeSlot.findUnique({ where: { id: req.params.id } });
  if (!slot || !slot.isActive && req.user?.role !== Role.ADMIN) return res.status(404).json({ error: "Time slot not found" });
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
