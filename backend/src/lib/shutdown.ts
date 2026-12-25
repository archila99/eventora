import type { Server } from "http";
import { backgroundDone } from "./background.js";
import { describe, log } from "./log.js";

/** Longer than the longest transaction, which is 10 seconds. A container has to allow a little more before it kills the process. */
export const SHUTDOWN_MS = 15_000;

let stopping = false;
/** Tells the readiness check that no new visitors should be sent here. */
export const isStopping = () => stopping;

type Parts = { server: Server; stopJobs: Array<() => Promise<void>>; disconnect: () => Promise<void>; exit: (code: number) => void; limitMs?: number };

/**
 * Ends the server without cutting anything off: takes no new requests, lets those under way finish, stops the jobs and then leaves
 * the database. If that takes too long it exits anyway. PostgreSQL undoes whatever was not committed by then.
 */
export async function shutDown(reason: string, { server, stopJobs, disconnect, exit, limitMs = SHUTDOWN_MS }: Parts): Promise<void> {
  // Ctrl+C often arrives more than once: from the terminal, npm and the file watcher.
  if (stopping) return;
  stopping = true;
  log("info", "shutdown_started", { reason });
  const timer = setTimeout(() => {
    log("error", "shutdown_timeout", { afterMs: limitMs });
    exit(1);
  }, limitMs);
  try {
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    // Browsers keep connections open for later requests. Without this they would hold up the end.
    const idle = setInterval(() => server.closeIdleConnections(), 100);
    server.closeIdleConnections();
    await Promise.all([closed, ...stopJobs.map((stop) => stop())]);
    clearInterval(idle);
    await backgroundDone();
    await disconnect();
    log("info", "shutdown_complete");
    clearTimeout(timer);
    exit(0);
  } catch (error) {
    log("error", "shutdown_failed", describe(error));
    clearTimeout(timer);
    exit(1);
  }
}
