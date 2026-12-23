import { ConfigError } from "./config/parseEnv.js";

// Log uncaught errors so they appear in hosting logs before exit
process.on("uncaughtException", (err) => {
  console.error("uncaughtException:", err);
  process.exit(1);
});
process.on("unhandledRejection", (reason, promise) => {
  console.error("unhandledRejection:", reason, promise);
  process.exit(1);
});

try {
  // Imported dynamically so invalid configuration is reported cleanly instead of as a module crash.
  const { startServer } = await import("./server.js");
  await startServer();
} catch (err) {
  console.error("[server] STARTUP FAILED:", err instanceof ConfigError ? err.message : err);
  process.exit(1);
}
