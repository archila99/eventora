import { ConfigError } from "./config/parseEnv.js";
import { describe, log } from "./lib/log.js";

/** Hosting logs must show why the process ended. */
function fatal(event: string, error: unknown): never {
  log("error", event, error instanceof ConfigError ? { message: error.message } : describe(error));
  process.exit(1);
}
process.on("uncaughtException", (error) => fatal("uncaught_exception", error));
process.on("unhandledRejection", (reason) => fatal("unhandled_rejection", reason));

try {
  // Imported dynamically so invalid configuration is reported cleanly instead of as a module crash.
  const { startServer } = await import("./server.js");
  await startServer();
} catch (error) {
  fatal("startup_failed", error);
}
