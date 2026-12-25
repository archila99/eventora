import { asyncHandler } from "../lib/asyncHandler.js";
import express, { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { Role } from "../types.js";
import { authMiddleware, requireEmailVerified, requireRole, type AuthRequest } from "../middleware/auth.js";
import { bookedEvent, forCustomer } from "../services/eventView.js";
import { purchaseReservation } from "../services/bookingService.js";

export const ticketsRouter = Router();

ticketsRouter.use(authMiddleware);
// Only customers book. Administrators read bookings through /admin.
ticketsRouter.use(requireRole(Role.USER));
ticketsRouter.use(requireEmailVerified);

/** Every ticket the customer ever bought, including refunded ones and those of cancelled events. */
ticketsRouter.get("/my", asyncHandler(async (req: AuthRequest, res) => {
  const list = await prisma.ticket.findMany({
    where: { userId: req.user!.userId, status: { in: ["SOLD", "REFUNDED"] } }, include: { event: { select: bookedEvent } }, orderBy: { purchasedAt: "desc" },
  });
  return res.json(list.map(forCustomer));
}));

ticketsRouter.post("/purchase/:reservationId", asyncHandler(async (req: express.Request & { user?: { userId: string } }, res) => {
  const { reservationId } = req.params;
  const userId = req.user!.userId;

  const tickets = await purchaseReservation(reservationId, userId);
  return res.json({ message: "Purchase confirmed", tickets });
}));
