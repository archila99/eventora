import { loadEnvFile } from "../config/loadEnvFile.js";
import { OperatorMessage } from "./terminalPrompt.js";

/**
 * Connects this short-lived process as the owner of the schema (MIGRATION_DATABASE_URL), who may delete old audit
 * records and empty their details. The running application may do neither. Call it before anything imports config/env.ts.
 */
export function connectAsOwner(): void {
  loadEnvFile();
  const owner = process.env.MIGRATION_DATABASE_URL?.trim();
  if (!owner) throw new OperatorMessage("MIGRATION_DATABASE_URL is required. In production, use the service \"maintenance\" of compose.yaml.");
  process.env.DATABASE_URL = owner;
}

/** Prisma messages can include query arguments, so unexpected errors are reported by type only. */
export function reportFailure(error: unknown, what: string): void {
  const known = error instanceof OperatorMessage || (error as Error)?.name === "ConfigError";
  const code = (error as { code?: unknown })?.code;
  console.error(known ? (error as Error).message : `${what} (${(error as Error)?.name ?? "unknown error"}${typeof code === "string" ? ` ${code}` : ""}).`);
  process.exitCode = 1;
}
