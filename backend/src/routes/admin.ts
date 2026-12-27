import { asyncHandler } from "../lib/asyncHandler.js";
import type { Prisma } from "@prisma/client";
import express, { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { RECORDS_PER_PAGE } from "../constants.js";
import { beyond, paging, sameList, toPage } from "../lib/paging.js";
import { matching, privateSearch, searchWords } from "../lib/search.js";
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

/**
 * Sorted by when the record was made. For a ticket that is when it was reserved, at most minutes before it was
 * bought. The time of purchase can be missing in old refunded tickets, so pages can't be based on it.
 */
const newest = [{ createdAt: "desc" as const }, { id: "desc" as const }];
const booking = {
  event: { select: { id: true, date: true, title: true, location: { select: { id: true, name: true } }, timeSlot: { select: { id: true, name: true, startTime: true, endTime: true } } } },
  user: { select: { id: true, email: true, name: true } },
};

const filterSchema = z.object({ eventId: z.string(), entityType: z.string(), entityId: z.string(), when: z.enum(["upcoming", "past", "all"]) }).partial()
  .extend({ search: searchWords }).extend(paging(RECORDS_PER_PAGE));
/** The page and optional filters. A repeated one arrives as a list, which is not a valid filter. */
function filters(req: express.Request) {
  const parsed = filterSchema.safeParse({ ...req.query, search: privateSearch(req) });
  if (!parsed.success) throw new RequestError(400, problem(parsed.error));
  return parsed.data;
}

adminRouter.get("/events", admin, onlyAdmin, asyncHandler(async (req, res) => {
  const { when = "all", search, limit, cursor } = filters(req);
  const where = matching(search, (text, id): Prisma.EventWhereInput[] => [{ title: text }, { artist: { name: text } }, { location: { name: text } }, { id }]);
  const of = sameList({ when: when === "all" ? undefined : when, search }, cursor);
  return res.json(await prisma.$transaction((tx) => adminEvents(tx, when, where, { limit, cursor }, of), { isolationLevel: "RepeatableRead" }));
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
  const { eventId, search, limit, cursor } = filters(req);
  const of = sameList({ eventId, search }, cursor);
  const where = { ...(eventId && { eventId }), ...matching(search, (text, id): Prisma.ReservationWhereInput[] => [{ user: { name: text } }, { user: { email: text } }, { event: { title: text } }, { id }]) };
  const list = await prisma.reservation.findMany({
    where: beyond(where, "createdAt", "desc", cursor), include: booking, orderBy: newest, take: limit + 1,
  });
  return res.json(toPage(list, limit, (r) => r.createdAt, (r) => r, of));
}));

adminRouter.get("/purchases", admin, onlyAdmin, asyncHandler(async (req, res) => {
  const { eventId, search, limit, cursor } = filters(req);
  const of = sameList({ eventId, search }, cursor);
  const where = {
    status: { in: ["SOLD", "REFUNDED"] }, ...(eventId && { eventId }),
    ...matching(search, (text, id): Prisma.TicketWhereInput[] => [{ user: { name: text } }, { user: { email: text } }, { event: { title: text } }, { id }, { reservationId: id }]),
  };
  const sold = await prisma.ticket.findMany({
    where: beyond(where, "createdAt", "desc", cursor), include: booking, orderBy: newest, take: limit + 1,
  });
  return res.json(toPage(sold, limit, (t) => t.createdAt, (t) => t, of));
}));

adminRouter.get("/audit", admin, onlyAdmin, asyncHandler(async (req, res) => {
  const { entityType, entityId, limit, cursor } = filters(req);
  const of = sameList({ entityType, entityId }, cursor);
  const logs = await prisma.auditLog.findMany({
    where: beyond({ ...(entityType && { entityType }), ...(entityId && { entityId }) }, "createdAt", "desc", cursor),
    include: { user: { select: { id: true, email: true } } }, orderBy: newest, take: limit + 1,
  });
  return res.json(toPage(logs, limit, (a) => a.createdAt, (a) => a, of));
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
