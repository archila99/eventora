import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

/** backend/.env, whether running from src/ or dist/ and whatever the working directory. */
const ENV_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".env");

/**
 * Only development reads backend/.env. Production receives its environment from the
 * platform, and tests from their runner, so neither can silently pick up local settings.
 * Variables that are already set always win.
 */
export function loadEnvFile(): void {
  if (process.env.NODE_ENV === "production" || process.env.NODE_ENV === "test") return;
  dotenv.config({ path: ENV_FILE, quiet: true });
}
