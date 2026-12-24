import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createApp } from "./app.js";
import { assertDataOnlyRole } from "./db/runtimeRole.js";
import { startReservationExpiryJob } from "./jobs/expireReservations.js";
import { startAuthCleanupJob } from "./jobs/cleanupAuth.js";
import { config } from "./config/env.js";
import { prisma } from "./lib/prisma.js";

export async function startServer() {
  console.log("[server] SERVER STARTING");
  try {
    // Configuration was already validated when config/env.ts was imported.
    console.log("[server] Environment:", config.nodeEnv);
    console.log("[server] Allowed frontend origin:", config.frontendOrigin);

    console.log("[server] Prisma connecting...");
    await prisma.$connect();
    console.log("[server] Prisma connected");
    // A compromised application must not be able to alter the schema or erase the audit log.
    if (config.isProduction) await assertDataOnlyRole(prisma);

    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const uploadsDir = path.join(__dirname, "..", "uploads");
    if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

    const frontendDir =
      config.isProduction
        ? path.resolve(__dirname, "..", "public")
        : undefined;
    const hasFrontend = frontendDir && fs.existsSync(frontendDir);
    if (frontendDir && !hasFrontend) {
      console.warn("[server] Frontend dir not found, serving API only:", frontendDir);
    }

    console.log("[server] Creating app...");
    const app = createApp({
      uploadsDir,
      frontendDir: hasFrontend ? frontendDir : undefined,
    });

    const PORT = config.port;
    console.log("[server] Binding port:", PORT);

    startReservationExpiryJob();
    startAuthCleanupJob();

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`[server] SERVER RUNNING on port ${PORT}`);
    });
  } catch (err) {
    console.error("[server] STARTUP FAILED:", err);
    process.exit(1);
  }
}

