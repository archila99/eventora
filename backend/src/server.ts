import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createApp } from "./app.js";
import { assertDataOnlyRole, runtimeAccessProblem } from "./db/runtimeRole.js";
import { startReservationExpiryJob } from "./jobs/expireReservations.js";
import { startAuthCleanupJob } from "./jobs/cleanupAuth.js";
import { config } from "./config/env.js";
import { log } from "./lib/log.js";
import { prisma } from "./lib/prisma.js";
import { shutDown } from "./lib/shutdown.js";

/** The caller reports errors. Configuration was already validated when config/env.ts was imported. */
export async function startServer() {
  log("info", "starting", { environment: config.nodeEnv, frontendOrigin: config.frontendOrigin });
  await prisma.$connect();
  // A compromised application must not be able to alter the schema or erase the audit log.
  if (config.isProduction) {
    await assertDataOnlyRole(prisma);
    const problem = await runtimeAccessProblem(prisma);
    if (problem) throw new Error(`The database is not ready; apply the migrations first (${problem})`);
  }

  const here = path.dirname(fileURLToPath(import.meta.url));
  const uploadsDir = path.join(here, "..", "uploads");
  fs.mkdirSync(uploadsDir, { recursive: true });
  const frontendDir = config.isProduction ? path.resolve(here, "..", "public") : undefined;
  const hasFrontend = frontendDir && fs.existsSync(frontendDir);
  if (frontendDir && !hasFrontend) log("warn", "frontend_missing", { directory: frontendDir });

  const app = createApp({ uploadsDir, frontendDir: hasFrontend ? frontendDir : undefined });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => {
    const listening = app.listen(config.port, config.host, () => resolve(listening)).once("error", reject);
  });
  log("info", "started", { host: config.host, port: config.port });
  if (!config.isProduction) console.log(`[server] http://${config.host}:${config.port}`);

  const stopJobs = [startReservationExpiryJob(), startAuthCleanupJob()];
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => { void shutDown(signal, { server, stopJobs, disconnect: () => prisma.$disconnect(), exit: (code) => process.exit(code) }); });
  }
}
