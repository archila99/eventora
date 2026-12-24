import express, { type NextFunction, type Request, type Response } from "express";
import path from "path";
import cookieParser from "cookie-parser";
import cors from "cors";
import { config } from "./config/env.js";
import { apiRouter } from "./routes/api.js";
import { clientError, noStore, rejectNulInJson, rejectNulInUrl, requireOwnOrigin, securityHeaders } from "./lib/httpSecurity.js";
import { RequestError } from "./lib/requestError.js";
import { BookingError, databaseBusy } from "./lib/bookingTransaction.js";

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
  app.use(securityHeaders);

  // Root health check for probes — no CORS required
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
  app.use(express.json({ reviver: rejectNulInJson, inflate: false }));

  // Static endpoint for legacy local uploads (no new uploads are accepted)
  app.use("/api/uploads", express.static(uploadsDir));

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
    if (err instanceof BookingError) return res.status(err.status).json({ error: err.message });
    if (databaseBusy(err)) {
      res.setHeader("Retry-After", "1");
      return res.status(503).json({ error: "Database is busy. Please try again." });
    }
    const refused = clientError(err);
    if (err instanceof RequestError && err.retryAfterSeconds) res.setHeader("Retry-After", String(err.retryAfterSeconds));
    if (refused) return res.status(refused.status).json({ error: refused.message });
    const msg = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? err.stack : undefined;
    console.error("[Error]", req.method, req.path, msg, stack || "");
    if (res.headersSent) return;
    res.status(500).json({ error: "Internal Server Error" });
  });

  return app;
}

