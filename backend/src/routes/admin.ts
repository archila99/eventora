import { asyncHandler } from "../lib/asyncHandler.js";
import express, { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { problem } from "../lib/validation.js";
import { authMiddleware, requireRole, type AuthRequest } from "../middleware/auth.js";
import { RequestError } from "../lib/requestError.js";
import { parseReason } from "../lib/reason.js";
import { adminEvents } from "../services/eventView.js";
import { Role } from "../types.js";
import { cancelEvent, changeEventCapacity, refundTicket } from "../services/bookingService.js";
import { hideComment, restoreComment } from "../services/commentService.js";
import { hideEvent, restoreEvent } from "../services/moderationService.js";
import { deactivateUser, reactivateUser } from "../services/userService.js";
export const adminRouter = Router();
const admin = authMiddleware;
const onlyAdmin = requireRole(Role.ADMIN);

/** Optional filters. A repeated one arrives as a list, which is not a valid filter. */
function filters(req: express.Request) {
  const parsed = z.object({ eventId: z.string(), entityType: z.string(), entityId: z.string() }).partial().safeParse(req.query);
  if (!parsed.success) throw new RequestError(400, problem(parsed.error));
  return parsed.data;
}

adminRouter.get("/events", admin, onlyAdmin, asyncHandler(async (_req, res) => {
  return res.json(await prisma.$transaction((tx) => adminEvents(tx), { isolationLevel: "RepeatableRead" }));
}));

adminRouter.post("/events/:id/cancel", admin, onlyAdmin, asyncHandler(async (req: AuthRequest, res) => {
  return res.json({ message: "Event cancelled", ...await cancelEvent(req.params.id, req.user!.userId, parseReason(req.body)) });
}));

adminRouter.post("/events/:id/hide", admin, onlyAdmin, asyncHandler(async (req: AuthRequest, res) => {
  await hideEvent(req.params.id, req.user!.userId, parseReason(req.body));
  return res.json({ message: "Event hidden" });
}));

adminRouter.post("/events/:id/restore", admin, onlyAdmin, asyncHandler(async (req: AuthRequest, res) => {
  await restoreEvent(req.params.id, req.user!.userId, parseReason(req.body));
  return res.json({ message: "Event restored" });
}));

adminRouter.post("/comments/:id/hide", admin, onlyAdmin, asyncHandler(async (req: AuthRequest, res) => {
  await hideComment(req.params.id, req.user!.userId, parseReason(req.body));
  return res.json({ message: "Comment hidden" });
}));

adminRouter.post("/comments/:id/restore", admin, onlyAdmin, asyncHandler(async (req: AuthRequest, res) => {
  await restoreComment(req.params.id, req.user!.userId, parseReason(req.body));
  return res.json({ message: "Comment restored" });
}));

const overrideCapacitySchema = z.object({ capacity: z.number().int().positive() });

adminRouter.patch(
  "/events/:id/capacity",
  admin,
  onlyAdmin,
  asyncHandler(async (req: express.Request & { user?: { userId: string } }, res) => {
    const parsed = overrideCapacitySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
    const capacity = await changeEventCapacity(req.params.id, parsed.data.capacity, req.user!.userId);
    return res.json({ message: "Capacity updated", capacity });
  })
);

adminRouter.get("/reservations", admin, onlyAdmin, asyncHandler(async (req, res) => {
  const { eventId } = filters(req);
  const list = await prisma.reservation.findMany({
    where: eventId ? { eventId } : {},
    include: {
      event: {
        select: { id: true, date: true, title: true, location: true, timeSlot: true },
      },
      user: { select: { id: true, email: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return res.json(list);
}));

adminRouter.get("/purchases", admin, onlyAdmin, asyncHandler(async (req, res) => {
  const { eventId } = filters(req);
  const sold = await prisma.ticket.findMany({
    where: { status: { in: ["SOLD", "REFUNDED"] }, ...(eventId ? { eventId } : {}) },
    include: {
      event: {
        select: { id: true, date: true, title: true, location: true, timeSlot: true },
      },
      user: { select: { id: true, email: true, name: true } },
    },
    orderBy: { purchasedAt: "desc" },
  });
  return res.json(sold);
}));

adminRouter.get("/audit", admin, onlyAdmin, asyncHandler(async (req, res) => {
  const { entityType, entityId } = filters(req);
  const logs = await prisma.auditLog.findMany({
    where: {
      ...(entityType ? { entityType } : {}),
      ...(entityId ? { entityId } : {}),
    },
    include: { user: { select: { id: true, email: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return res.json(logs);
}));

adminRouter.post(
  "/tickets/:id/refund",
  admin,
  onlyAdmin,
  asyncHandler(async (req: express.Request & { user?: { userId: string } }, res) => {
    await refundTicket(req.params.id, req.user!.userId);
    return res.json({ message: "Ticket refunded" });
  })
);

adminRouter.patch("/users/:id/deactivate", admin, onlyAdmin, asyncHandler(async (req: AuthRequest, res) => {
  const reason = req.body?.reason === undefined ? undefined : parseReason(req.body);
  const { changed } = await deactivateUser(req.params.id, req.user!.userId, reason);
  return res.json({ message: changed ? "Account deactivated; its history is kept" : "This account was already deactivated", changed });
}));

adminRouter.patch("/users/:id/reactivate", admin, onlyAdmin, asyncHandler(async (req: AuthRequest, res) => {
  await reactivateUser(req.params.id, req.user!.userId, parseReason(req.body));
  return res.json({ message: "Account reactivated. The person has to log in again." });
}));
