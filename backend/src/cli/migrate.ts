/**
 * Applies pending migrations as the schema owner, then grants the application role its access.
 *   development: npm run db:migrate      production: node dist/cli/migrate.js
 * Uses MIGRATION_DATABASE_URL (owner) and DATABASE_URL (application). Never seeds data.
 */
import { spawnSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";
import { loadEnvFile } from "../config/loadEnvFile.js";
import { applyRuntimePrivileges, assertDataOnlyRole } from "../db/runtimeRole.js";
import { OperatorMessage } from "./terminalPrompt.js";

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function databaseUrl(name: string): URL {
  let url: URL | undefined;
  try { url = new URL(process.env[name] ?? ""); } catch { /* reported below */ }
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol) || !url.username || url.pathname.length < 2) {
    throw new OperatorMessage(`${name} must be a PostgreSQL URL with a user and database name`);
  }
  return url;
}

async function main() {
  loadEnvFile();
  const owner = databaseUrl("MIGRATION_DATABASE_URL");
  const runtime = databaseUrl("DATABASE_URL");
  const target = (u: URL) => `${u.hostname}:${u.port || "5432"}${u.pathname}`;
  if (target(owner) !== target(runtime)) {
    throw new OperatorMessage("MIGRATION_DATABASE_URL and DATABASE_URL must point to the same database");
  }
  const role = decodeURIComponent(runtime.username);
  if (role === decodeURIComponent(owner.username)) {
    throw new OperatorMessage("Migrations and the application must use different database roles");
  }

  // Imported only now: loading Prisma reads backend/.env in every environment, and the URLs
  // above must come from the real environment in production.
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient({ datasources: { db: { url: owner.href } } });
  try {
    // Check before changing anything.
    await assertDataOnlyRole(db, role);
    const result = spawnSync(process.execPath, [path.join(backendRoot, "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
      cwd: backendRoot, stdio: "inherit", env: { ...process.env, DATABASE_URL: owner.href },
    });
    if (result.status !== 0) throw new OperatorMessage("Migration failed; application access was not changed");
    await db.$transaction((tx) => applyRuntimePrivileges(tx, role));
    await assertDataOnlyRole(db, role);
    console.log(`Migrations applied. Application role "${role}" has data access only.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  // Connection errors name the host and user but never the password.
  console.error(error instanceof Error ? error.message : "Migration failed");
  process.exitCode = 1;
});
