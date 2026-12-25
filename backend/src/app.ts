import express, { type NextFunction, type Request, type Response } from "express";
import path from "path";
import cookieParser from "cookie-parser";
import cors from "cors";
import { config } from "./config/env.js";
import { apiRouter } from "./routes/api.js";
import { clientError, noStore, rejectNulInJson, rejectNulInUrl, requireOwnOrigin, securityHeaders } from "./lib/httpSecurity.js";
import { RequestError } from "./lib/requestError.js";
import { databaseBusy, databaseUnavailable } from "./lib/bookingTransaction.js";
import { describe, log, logFor } from "./lib/log.js";
import { requestLog, routeOf } from "./lib/requestLog.js";
import "./lib/validation.js"; // sets the wording of every validation message

logFor(config.nodeEnv);

type CreateAppOptions = {
  uploadsDir: string;
  /** When set (e.g. in production), serve frontend static files and SPA fallback */
  frontendDir?: string;
};

export function createApp({ uploadsDir, frontendDir }: CreateAppOptions) {
  const app = express();
  app.disable("x-powered-by");
  // Makes req.ip the real client behind that many reverse proxies. Limits per address depend on it.
  app.set("trust proxy", config.trustedProxies);
  // Without this, ?status[not]=x would become an object and reach a database filter.
  app.set("query parser", "simple");
  app.use(requestLog);
  app.use(securityHeaders);

  // Liveness: this process answers. Says nothing about the database; see /api/health/db.
  app.get("/health", (_req, res) => {
    res.status(200).json({ ok: true });
  });

  app.use(
    cors({
      origin: (origin, cb) => {
        // Allow non-browser requests (no Origin) like curl, server-to-server, health checks.
        if (!origin) return cb(null, true);
        if (origin === config.frontendOrigin) return cb(null, true);
        return cb(new RequestError(403, "Origin not allowed"));
      },
      credentials: true,
    })
  );
  app.use(rejectNulInUrl);
  app.use(requireOwnOrigin);
  app.use(cookieParser());
  // Our frontend never compresses request bodies, and body-parser has had security problems when unpacking them.
  app.use(express.json({ reviver: rejectNulInJson, inflate: false, limit: "100kb" }));

  // Images uploaded for older events. Served only through their event, which may be hidden.
  app.locals.uploadsDir = uploadsDir;

  // Main API router
  app.use("/api", noStore, apiRouter);

  // Production: serve built frontend and SPA fallback
  if (frontendDir) {
    const resolvedFrontendDir = path.resolve(frontendDir);
    app.use(express.static(resolvedFrontendDir, { index: false }));
    app.get("*", (req, res, next) => {
      res.sendFile("index.html", { root: resolvedFrontendDir }, (err: unknown) => {
        if (err) next(err);
      });
    });
  }

  // Catch errors and send 500 (avoid sending after headers sent → malformed response)
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return _next(err);
    const where = { method: req.method, route: routeOf(req, res) };
    if (databaseBusy(err)) {
      log("warn", "database_busy", { ...where, ...describe(err), stack: undefined });
      res.setHeader("Retry-After", "1");
      return res.status(503).json({ error: "Database is busy. Please try again." });
    }
    if (databaseUnavailable(err)) {
      log("error", "database_unavailable", { ...where, ...describe(err), stack: undefined });
      res.setHeader("Retry-After", "5");
      return res.status(503).json({ error: "Eventora is temporarily unavailable. Please try again in a moment." });
    }
    const refused = clientError(err);
    if (err instanceof RequestError && err.retryAfterSeconds) res.setHeader("Retry-After", String(err.retryAfterSeconds));
    if (refused) return res.status(refused.status).json({ error: refused.message, ...(err instanceof RequestError && err.extra) });
    log("error", "request_failed", { ...where, ...describe(err) });
    res.status(500).json({ error: "Internal Server Error" });
  });

  return app;
}

