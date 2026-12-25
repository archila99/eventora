import { asyncHandler } from "../lib/asyncHandler.js";
import express, { Router } from "express";
import path from "path";
import { fileURLToPath } from "url";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadsDir = path.join(__dirname, "..", "..", "uploads");
import { authMiddleware, requireRole, type AuthRequest } from "../middleware/auth.js";
import { withEventImageDisplayUrl, streamGcsImageToResponse } from "../lib/storage.js";
import { Role } from "../types.js";
import { createComment, deleteComment } from "../services/commentService.js";
import { publishEvent } from "../services/eventService.js";

const createEventSchema = z.object({
  locationId: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timeSlotId: z.string(),
  capacity: z.number().int().positive(),
  title: z.string().optional(),
  description: z.string().optional(),
  imageUrl: z.string().optional(),
});

const createCommentSchema = z.object({
  content: z.string().trim().min(1, "Comment cannot be empty").max(500, "Comment is too long (max 500 characters)"),
  parentId: z.string().optional(),
});

export const eventsRouter = Router();

eventsRouter.get("/", asyncHandler(async (req, res, next) => {
  try {
    const status = req.query.status as string | undefined;
    const date = req.query.date as string | undefined; // exact date filter (legacy)
    const fromDate = req.query.fromDate as string | undefined; // upcoming filter: date >= fromDate
    const result = await prisma.$transaction(async tx => {
      const list = await tx.event.findMany({
        where: {
          status: status === "CANCELLED" ? "CANCELLED" : "APPROVED",
          ...(date ? { date } : {}),
          ...(fromDate ? { date: { gte: fromDate } } : {}),
        },
        include: {
          artist: { select: { id: true, name: true } },
          location: { select: { id: true, name: true, maxCapacity: true } },
          timeSlot: { select: { id: true, name: true, startTime: true, endTime: true } },
        },
        orderBy: { date: "asc" },
      });
      const withAvailable = list.map((e) => {
        return tx.ticket.count({ where: { eventId: e.id, status: { in: ["RESERVED", "SOLD"] } } }).then((taken) => ({
          ...e,
          taken,
          available: e.capacity - taken,
        }));
      });
      const result = await Promise.all(withAvailable);
      const withDisplayUrl = result.map((e) => withEventImageDisplayUrl(e));
      return withDisplayUrl;
    }, { isolationLevel: "RepeatableRead" });
    return res.json(result);
  } catch (e) {
    next(e);
  }
}));

eventsRouter.get("/:id/image", asyncHandler(async (req, res, next) => {
  try {
    const event = await prisma.event.findUnique({
      where: { id: req.params.id },
      select: { imageUrl: true },
    });
    if (!event?.imageUrl) return res.status(404).end();
    const streamed = await streamGcsImageToResponse(event.imageUrl, res);
    if (streamed) return;
    if (event.imageUrl.startsWith("/api/uploads/")) {
      const filename = event.imageUrl.replace(/^\/api\/uploads\//, "");
      if (!filename || filename.includes("..")) return res.status(404).end();
      return res.sendFile(filename, { root: uploadsDir }, (err) => {
        if (err && !res.headersSent) res.status(404).end();
      });
    }
    return res.status(404).end();
  } catch (e) {
    next(e);
  }
}));

eventsRouter.get("/:id", asyncHandler(async (req, res, next) => {
  try {
    const result = await prisma.$transaction(async tx => {
      const event = await tx.event.findUnique({
        where: { id: req.params.id },
        include: {
          artist: { select: { id: true, name: true } },
          location: { select: { id: true, name: true, maxCapacity: true } },
          timeSlot: { select: { id: true, name: true, startTime: true, endTime: true } },
        },
      });
      if (!event) return null;
      const taken = await tx.ticket.count({ where: { eventId: event.id, status: { in: ["RESERVED", "SOLD"] } } });
      const withDisplayUrl = withEventImageDisplayUrl({ ...event, taken, available: event.capacity - taken });
      return withDisplayUrl;
    }, { isolationLevel: "RepeatableRead" });
    if (!result) return res.status(404).json({ error: "Event not found" });
    return res.json(result);
  } catch (e) {
    next(e);
  }
}));

eventsRouter.get("/:id/comments", asyncHandler(async (req, res) => {
  const eventId = req.params.id;
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { id: true } });
  if (!event) return res.status(404).json({ error: "Event not found" });

  const list = await prisma.eventComment.findMany({
    where: { eventId },
    include: { user: { select: { id: true, name: true, role: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return res.json(list);
}));

eventsRouter.post("/:id/comments", authMiddleware, asyncHandler(async (req: AuthRequest, res) => {
  const parsed = createCommentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  return res.status(201).json(await createComment(req.params.id, req.user!.userId, parsed.data));
}));

eventsRouter.delete("/:id/comments/:commentId", authMiddleware, asyncHandler(async (req: AuthRequest, res) => {
  await deleteComment(req.params.id, req.params.commentId, req.user!.userId);
  return res.json({ message: "Comment deleted" });
}));

eventsRouter.post("/", authMiddleware, requireRole(Role.ARTIST), asyncHandler(async (req: AuthRequest, res) => {
  const parsed = createEventSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  return res.status(201).json(withEventImageDisplayUrl(await publishEvent(req.user!.userId, parsed.data)));
}));

eventsRouter.get(
  "/my/requests",
  authMiddleware,
  requireRole(Role.ARTIST),
  asyncHandler(async (req: express.Request & { user?: { userId: string } }, res, next) => {
    try {
      const list = await prisma.event.findMany({
        where: { artistId: req.user!.userId, status: "APPROVED" },
        include: {
          artist: { select: { id: true, name: true } },
          location: { select: { id: true, name: true } },
          timeSlot: { select: { id: true, name: true, startTime: true, endTime: true } },
        },
        orderBy: [{ date: "asc" }, { createdAt: "desc" }],
      });
      const withDisplayUrl = list.map((e) => withEventImageDisplayUrl(e));
      return res.json(withDisplayUrl);
    } catch (e) {
      next(e);
    }
  })
);
