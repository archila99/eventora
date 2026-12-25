import { asyncHandler } from "../lib/asyncHandler.js";
import express, { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { Role } from "../types.js";
import { authMiddleware, requireEmailVerified, requireRole } from "../middleware/auth.js";
import { purchaseReservation } from "../services/bookingService.js";

export const ticketsRouter = Router();

ticketsRouter.use(authMiddleware);
// Only customers book. Administrators read bookings through /admin.
ticketsRouter.use(requireRole(Role.USER));
ticketsRouter.use(requireEmailVerified);

ticketsRouter.get("/my", asyncHandler(async (req: express.Request & { user?: { userId: string } }, res) => {
  const list = await prisma.ticket.findMany({
    where: { userId: req.user!.userId, status: "SOLD" },
    include: {
      event: {
        select: {
          id: true,
          date: true,
          title: true,
          status: true,
          location: true,
          timeSlot: true,
        },
      },
    },
    orderBy: { purchasedAt: "desc" },
  });
  return res.json(list);
}));

ticketsRouter.post("/purchase/:reservationId", asyncHandler(async (req: express.Request & { user?: { userId: string } }, res) => {
  const { reservationId } = req.params;
  const userId = req.user!.userId;

  const tickets = await purchaseReservation(reservationId, userId);
  return res.json({ message: "Purchase confirmed", tickets });
}));
