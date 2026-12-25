import type { Request, Response, NextFunction, RequestHandler } from "express";

export function asyncHandler(handler: (req: Request, res: Response, next: NextFunction) => unknown): RequestHandler {
  return (req, res, next) => {
    // For the log. Express forgets the first part of the address when an error leaves the router.
    if (req.route) res.locals.route = req.baseUrl + (req.route.path === "/" ? "" : req.route.path);
    Promise.resolve().then(() => handler(req, res, next)).catch(next);
  };
}
