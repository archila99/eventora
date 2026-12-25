import { asyncHandler } from "../lib/asyncHandler.js";
import { Router } from "express";
import path from "path";
import { fileURLToPath } from "url";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { problem } from "../lib/validation.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadsDir = path.join(__dirname, "..", "..", "uploads");
import { authMiddleware, requireRole, type AuthRequest } from "../middleware/auth.js";
import { streamGcsImageToResponse } from "../lib/storage.js";
import { Role } from "../types.js";
import { createComment, deleteComment } from "../services/commentService.js";
import { cancelEvent } from "../services/bookingService.js";
import { editEvent, publishEvent } from "../services/eventService.js";
import { artistEvents, publicEvent, publicEvents } from "../services/eventView.js";
import { MAX_EVENT_DESCRIPTION, MAX_EVENT_TITLE } from "../constants.js";
import { parseReason } from "../lib/reason.js";

const eventText = {
  title: z.string().trim().max(MAX_EVENT_TITLE).optional(),
  description: z.string().trim().max(MAX_EVENT_DESCRIPTION).optional(),
  imageUrl: z.string().max(200).optional(),
};
const createEventSchema = z.object({
  locationId: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timeSlotId: z.string(),
  capacity: z.number().int().positive(),
  ...eventText,
});
// Strict, so that an attempt to change the date, venue or time is refused instead of ignored.
const editEventSchema = z.object(eventText).strict();

const createCommentSchema = z.object({
  content: z.string().trim().min(1, "Comment cannot be empty").max(500, "Comment is too long (max 500 characters)"),
  parentId: z.string().optional(),
});

export const eventsRouter = Router();

/** Reads events and their ticket counts at one moment, so that availability always adds up. */
const snapshot = { isolationLevel: "RepeatableRead" } as const;

eventsRouter.get("/", asyncHandler(async (req, res) => {
  const { status, date, fromDate } = req.query as Record<string, string | undefined>;
  const where = { status: status === "CANCELLED" ? "CANCELLED" : "APPROVED", ...(date ? { date } : {}), ...(fromDate ? { date: { gte: fromDate } } : {}) };
  return res.json(await prisma.$transaction((tx) => publicEvents(tx, where), snapshot));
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

eventsRouter.get("/:id", asyncHandler(async (req, res) => {
  const event = await prisma.$transaction((tx) => publicEvent(tx, req.params.id), snapshot);
  return event ? res.json(event) : res.status(404).json({ error: "Event not found" });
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
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  return res.status(201).json(await createComment(req.params.id, req.user!.userId, parsed.data));
}));

eventsRouter.delete("/:id/comments/:commentId", authMiddleware, asyncHandler(async (req: AuthRequest, res) => {
  await deleteComment(req.params.id, req.params.commentId, req.user!.userId);
  return res.json({ message: "Comment deleted" });
}));

const artist = [authMiddleware, requireRole(Role.ARTIST)];

eventsRouter.post("/", artist, asyncHandler(async (req: AuthRequest, res) => {
  const parsed = createEventSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  return res.status(201).json(await publishEvent(req.user!.userId, parsed.data));
}));

eventsRouter.patch("/:id", artist, asyncHandler(async (req: AuthRequest, res) => {
  const parsed = editEventSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Only the title, description and image can be changed" });
  return res.json(await editEvent(req.params.id, req.user!.userId, parsed.data));
}));

eventsRouter.post("/:id/cancel", artist, asyncHandler(async (req: AuthRequest, res) => {
  return res.json({ message: "Event cancelled", ...await cancelEvent(req.params.id, req.user!.userId, parseReason(req.body)) });
}));

eventsRouter.get("/my/requests", artist, asyncHandler(async (req: AuthRequest, res) => {
  return res.json(await prisma.$transaction((tx) => artistEvents(tx, req.user!.userId), snapshot));
}));
