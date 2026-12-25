import { asyncHandler } from "../lib/asyncHandler.js";
import express, { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { Role } from "../types.js";
import { authMiddleware, requireEmailVerified, requireRole, type AuthRequest } from "../middleware/auth.js";
import { beyond, paging, toPage } from "../lib/paging.js";
import { problem } from "../lib/validation.js";
import { bookedEvent, forCustomer } from "../services/eventView.js";
import { createReservation } from "../services/bookingService.js";
import { MAX_TICKETS_PER_USER_PER_EVENT, MIN_TICKETS_PER_RESERVATION, RECORDS_PER_PAGE } from "../constants.js";

const createSchema = z.object({
  eventId: z.string().min(1, "eventId is required"),
  quantity: z.coerce.number().min(MIN_TICKETS_PER_RESERVATION).max(MAX_TICKETS_PER_USER_PER_EVENT).int(),
});

const ownPage = z.object(paging(RECORDS_PER_PAGE));

export const reservationsRouter = Router();

reservationsRouter.use(authMiddleware);
// Only customers book. Administrators read bookings through /admin.
reservationsRouter.use(requireRole(Role.USER));
reservationsRouter.use(requireEmailVerified);

reservationsRouter.get("/my", asyncHandler(async (req: AuthRequest, res) => {
  const parsed = ownPage.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  const { limit, cursor } = parsed.data;
  const list = await prisma.reservation.findMany({
    where: beyond({ userId: req.user!.userId }, "createdAt", "desc", cursor),
    include: { event: { select: bookedEvent } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1,
  });
  return res.json(toPage(list, limit, (row) => row.createdAt, forCustomer));
}));

reservationsRouter.post("/", asyncHandler(async (req: express.Request & { user?: { userId: string } }, res) => {
  const body = req.body;
  if (!body || typeof body !== "object") {
    return res.status(400).json({ error: "Request body must be JSON with eventId and quantity" });
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const message = first ? `${first.path.join(".")}: ${first.message}` : "Invalid request body";
    const hint = ` (received eventId: ${body.eventId !== undefined ? "yes" : "no"}, quantity: ${body.quantity !== undefined ? body.quantity : "missing"})`;
    return res.status(400).json({ error: message + hint });
  }
  const { eventId, quantity } = parsed.data;
  const userId = req.user!.userId;

  const result = await createReservation(eventId, userId, quantity);
  return res.status(201).json(result);
}));

reservationsRouter.get("/:id", asyncHandler(async (req: express.Request & { user?: { userId: string } }, res) => {
  const r = await prisma.reservation.findFirst({
    where: { id: req.params.id, userId: req.user!.userId },
    include: { event: { select: bookedEvent }, tickets: true },
  });
  if (!r) return res.status(404).json({ error: "Reservation not found" });
  return res.json(forCustomer(r));
}));
