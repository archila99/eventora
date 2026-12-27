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

/** Where `account.ts` saves copies of personal data. Set by deploy/account.sh, so that they land in a folder only the operator can read. */
export function exportFolder(): string {
  const folder = process.env.ACCOUNT_EXPORT_DIR;
  if (!folder) throw new OperatorMessage("Set ACCOUNT_EXPORT_DIR to the folder for the copy. deploy/account.sh does it by itself.");
  return folder;
}
