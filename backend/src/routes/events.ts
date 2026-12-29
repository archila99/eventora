import { asyncHandler } from "../lib/asyncHandler.js";
import type { Prisma } from "@prisma/client";
import { raw, Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { paging, sameList } from "../lib/paging.js";
import { matching, searchWords } from "../lib/search.js";
import { characters, problem } from "../lib/validation.js";
import { authMiddleware, optionalAuth, requireRole, viewer, type AuthRequest } from "../middleware/auth.js";
import { isCalendarDate } from "../lib/eventTime.js";
import { PHOTOS, UPLOADS } from "../lib/storage.js";
import { Role } from "../types.js";
import { commentsFor, createComment, withdrawComment } from "../services/commentService.js";
import { cancelEvent } from "../services/bookingService.js";
import { editEvent, publishEvent } from "../services/eventService.js";
import { MAX_PHOTO_BYTES, PHOTO_TYPES, savePhoto } from "../services/photoService.js";
import { artistEvents, eventFor, mayView, publicEvents } from "../services/eventView.js";
import { COMMENTS_PER_PAGE, EVENTS_PER_PAGE, MAX_COMMENT_LENGTH, MAX_EVENT_DESCRIPTION, MAX_EVENT_TITLE, RECORDS_PER_PAGE } from "../constants.js";
import { parseReason } from "../lib/reason.js";

const eventText = {
  title: z.string().trim().check(characters(0, MAX_EVENT_TITLE)).optional(),
  description: z.string().trim().check(characters(0, MAX_EVENT_DESCRIPTION)).optional(),
  imageUrl: z.string().check(characters(0, 200)).optional(),
};
const calendarDate = z.string().refine(isCalendarDate, "This date does not exist. Use YYYY-MM-DD.");
/** An empty filter, as a cleared form field sends it, counts as none. */
const dateFilter = z.union([z.literal("").transform(() => undefined), calendarDate]).optional();
const listSchema = z.object({
  when: z.enum(["upcoming", "past"]).default("upcoming"),
  status: z.enum(["APPROVED", "CANCELLED"]).default("APPROVED"),
  date: dateFilter, fromDate: dateFilter, toDate: dateFilter,
  search: searchWords,
  locationId: z.union([z.literal("").transform(() => undefined), z.string().regex(/^[\w-]{1,100}$/, "This is not a venue ID")]).optional(),
  ...paging(EVENTS_PER_PAGE),
}).refine(({ fromDate, toDate }) => !fromDate || !toDate || fromDate <= toDate, { path: ["toDate"], message: "The end date is before the start date" }).refine(({ when, status }) => when === "upcoming" || status === "APPROVED", { path: ["status"], message: "Past events that were cancelled are not listed" });
const ownPage = z.object(paging(RECORDS_PER_PAGE));
const commentPage = z.object(paging(COMMENTS_PER_PAGE, COMMENTS_PER_PAGE));
const createEventSchema = z.object({
  locationId: z.string(),
  date: calendarDate,
  timeSlotId: z.string(),
  capacity: z.number().int().positive(),
  ...eventText,
});
// Strict, so that an attempt to change the date, venue or time is refused instead of ignored.
const editEventSchema = z.object(eventText).strict();

const createCommentSchema = z.object({
  content: z.string().trim().min(1, "Comment cannot be empty").check(characters(0, MAX_COMMENT_LENGTH)),
  parentId: z.string().optional(),
});

export const eventsRouter = Router();

/** Reads events and their ticket counts at one moment, so that availability always adds up. */
const snapshot = { isolationLevel: "RepeatableRead" } as const;

eventsRouter.get("/", asyncHandler(async (req, res) => {
  const parsed = listSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  const { when, status, date, fromDate, toDate, search, locationId, ...page } = parsed.data;
  const where = {
    status, date: { ...(date && { equals: date }), ...(fromDate && { gte: fromDate }), ...(toDate && { lte: toDate }) }, ...(locationId && { locationId }),
    ...matching(search, (text): Prisma.EventWhereInput[] => [{ title: text }, { description: text }, { artist: { name: text } }, { location: { name: text } }]),
  };
  const of = sameList({ when: when === "past" ? when : undefined, status: status === "CANCELLED" ? status : undefined, date, fromDate, toDate, locationId, search }, page.cursor);
  return res.json(await prisma.$transaction((tx) => publicEvents(tx, when, where, page, of), snapshot));
}));

/** Uploaded images. They follow the same rule as the event itself. */
eventsRouter.get("/:id/image", optionalAuth, asyncHandler(async (req: AuthRequest, res) => {
  const event = await mayView(viewer(req), req.params.id) && await prisma.event.findUnique({ where: { id: req.params.id }, select: { imageUrl: true } });
  if (event && event.imageUrl?.startsWith(PHOTOS)) {
    const photo = await prisma.eventPhoto.findUnique({ where: { eventId: req.params.id }, select: { data: true } });
    return photo ? res.type("image/webp").send(photo.data) : res.status(404).end();
  }
  if (!event || !event.imageUrl?.startsWith(UPLOADS)) return res.status(404).end();
  // sendFile refuses names that lead outside the folder.
  return res.sendFile(event.imageUrl.slice(UPLOADS.length), { root: req.app.locals.uploadsDir }, (err) => { if (err && !res.headersSent) res.status(404).end(); });
}));

eventsRouter.get("/:id", optionalAuth, asyncHandler(async (req: AuthRequest, res) => {
  const event = await prisma.$transaction((tx) => eventFor(tx, viewer(req), req.params.id), snapshot);
  return event ? res.json(event) : res.status(404).json({ error: "Event not found" });
}));

eventsRouter.get("/:id/comments", optionalAuth, asyncHandler(async (req: AuthRequest, res) => {
  const eventId = req.params.id;
  if (!(await mayView(viewer(req), eventId))) return res.status(404).json({ error: "Event not found" });
  const parsed = commentPage.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  return res.json(await commentsFor(viewer(req), eventId, parsed.data));
}));

eventsRouter.post("/:id/comments", authMiddleware, asyncHandler(async (req: AuthRequest, res) => {
  const parsed = createCommentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  return res.status(201).json(await createComment(req.params.id, req.user!.userId, parsed.data));
}));

eventsRouter.delete("/:id/comments/:commentId", authMiddleware, asyncHandler(async (req: AuthRequest, res) => {
  await withdrawComment(req.params.id, req.params.commentId, req.user!.userId);
  return res.json({ message: "Comment withdrawn" });
}));

const artist = [authMiddleware, requireRole(Role.ARTIST)];

eventsRouter.post("/", artist, asyncHandler(async (req: AuthRequest, res) => {
  const parsed = createEventSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  return res.status(201).json(await publishEvent(req.user!.userId, parsed.data));
}));

/** The body is the picture itself. It is read only after the checks for who is sending it. */
eventsRouter.post("/photos", artist, raw({ type: PHOTO_TYPES, limit: MAX_PHOTO_BYTES, inflate: false }), asyncHandler(async (req: AuthRequest, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "Choose a JPEG, PNG or WebP picture." });
  return res.status(201).json(await savePhoto(req.user!.userId, req.body));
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
  const parsed = ownPage.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: problem(parsed.error) });
  return res.json(await prisma.$transaction((tx) => artistEvents(tx, req.user!.userId, parsed.data), snapshot));
}));
