import { asyncHandler } from "../lib/asyncHandler.js";
import { Router } from "express";
import { config } from "../config/env.js";
import { botCheck } from "../lib/botCheck.js";
import { runtimeAccessProblem } from "../db/runtimeRole.js";
import { describe, log } from "../lib/log.js";
import { prisma } from "../lib/prisma.js";
import { isStopping } from "../lib/shutdown.js";
import { authRouter } from "./auth.js";
import { usersRouter } from "./users.js";
import { locationsRouter } from "./locations.js";
import { timeSlotsRouter } from "./timeSlots.js";
import { eventsRouter } from "./events.js";
import { reservationsRouter } from "./reservations.js";
import { ticketsRouter } from "./tickets.js";
import { adminRouter } from "./admin.js";

export const apiRouter = Router();

apiRouter.use("/auth", authRouter);
apiRouter.use("/users", usersRouter);
apiRouter.use("/locations", locationsRouter);
apiRouter.use("/time-slots", timeSlotsRouter);
apiRouter.use("/events", eventsRouter);
apiRouter.use("/reservations", reservationsRouter);
apiRouter.use("/tickets", ticketsRouter);
apiRouter.use("/admin", adminRouter);

/** Public settings that the pages need. Read while running, so one image works with any keys. Never add a secret. */
apiRouter.get("/config", (_req, res) => res.json({ turnstileSiteKey: botCheck.settings?.siteKey ?? null, privacyContact: config.privacyContact }));

/** Liveness. A failing database must not make anyone restart a healthy process. */
apiRouter.get("/health", (_req, res) => res.json({ ok: true }));

const PATIENCE_MS = 3000;
/** Readiness: the database answers in time and lets this application use every table it needs. */
apiRouter.get("/health/db", asyncHandler(async (_req, res) => {
  let timer: NodeJS.Timeout | undefined;
  try {
    if (isStopping()) throw new Error("Shutting down");
    const slow = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("No answer in time")), PATIENCE_MS); });
    const problem = await Promise.race([runtimeAccessProblem(prisma), slow]);
    if (problem) throw new Error(problem);
    return res.json({ ok: true, db: "connected" });
  } catch (error) {
    log("error", "not_ready", { ...describe(error), stack: undefined });
    return res.status(503).json({ ok: false, db: "error" });
  } finally {
    clearTimeout(timer);
  }
}));

apiRouter.get("/health/storage", (_req, res) => {
  res.json({
    ok: true,
    message: "Event images ship with the frontend or are stored in the database. Uploaded ones are served by /api/events/:id/image.",
  });
});

// 404 for API: so we see path/method when a route is missing (e.g. old deployment)
apiRouter.use((req, res) => {
  res.status(404).json({ error: "Not Found", path: req.path, method: req.method });
});

