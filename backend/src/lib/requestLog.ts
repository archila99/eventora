import { randomUUID } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { currentRequest, log } from "./log.js";

/** The pattern of a route, such as /api/events/:id. Real addresses can contain search terms and personal data. */
export const routeOf = (req: Request, res: Response): string =>
  res.locals.route ?? (req.route ? req.baseUrl + req.route.path : "(no route)");

const HEALTH = /^\/(api\/)?health(\/|$)/;

/** Gives each request an ID, which the browser can report back, and logs how API requests ended. */
export function requestLog(req: Request, res: Response, next: NextFunction) {
  const requestId = randomUUID();
  const started = performance.now();
  const { path, method } = req;
  res.setHeader("X-Request-Id", requestId);
  res.once("close", () => {
    // Not finished: the client went away before the answer. That is normal while reading, but a change may have been saved.
    const aborted = !res.writableFinished;
    const failed = res.statusCode >= 500;
    if (!failed && (HEALTH.test(path) || !path.startsWith("/api/"))) return;
    currentRequest.run({ requestId }, () => log(failed ? "error" : aborted && method !== "GET" ? "warn" : "info", "request", {
      method, route: routeOf(req, res), status: res.statusCode, ms: Math.round(performance.now() - started), aborted: aborted || undefined,
    }));
  });
  currentRequest.run({ requestId }, next);
}
