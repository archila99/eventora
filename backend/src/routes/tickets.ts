import { asyncHandler } from "../lib/asyncHandler.js";
import express, { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { Role } from "../types.js";
import { authMiddleware, requireEmailVerified, requireRole, type AuthRequest } from "../middleware/auth.js";
import { RECORDS_PER_PAGE } from "../constants.js";
import { beyond, paging, toPage } from "../lib/paging.js";
import { problem } from "../lib/validation.js";
import { bookedEvent, forCustomer } from "../services/eventView.js";
import { purchaseReservation } from "../services/bookingService.js";

const ownPage = z.object(paging(RECORDS_PER_PAGE));

export const ticketsRouter = Router();

ticketsRouter.use(authMiddleware);
// Only customers book. Administrators read bookings through /admin.
ticketsRouter.use(requireRole(Role.USER));
ticketsRouter.use(requireEmailVerified);

/** Every ticket the customer ever bought, including refunded ones and those of cancelled events, latest first. */
ticketsRouter.get("/my", asyncHandler(async (req: AuthRequest, res) => {
  const parsed = ownPage.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  const { limit, cursor } = parsed.data;
  const list = await prisma.ticket.findMany({
    where: beyond({ userId: req.user!.userId, status: { in: ["SOLD", "REFUNDED"] } }, "createdAt", "desc", cursor),
    include: { event: { select: bookedEvent } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1,
  });
  return res.json(toPage(list, limit, (row) => row.createdAt, forCustomer));
}));

ticketsRouter.post("/purchase/:reservationId", asyncHandler(async (req: express.Request & { user?: { userId: string } }, res) => {
  const { reservationId } = req.params;
  const userId = req.user!.userId;

  const tickets = await purchaseReservation(reservationId, userId);
  return res.json({ message: "Purchase confirmed", tickets });
}));
