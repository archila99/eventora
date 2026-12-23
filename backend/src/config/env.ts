import { loadEnvFile } from "./loadEnvFile.js";
import { parseEnv } from "./parseEnv.js";

/**
 * Single source of truth for application settings. Loaded and validated once, while this
 * module is imported, so every importer sees final values regardless of import order.
 * Application code must import this instead of reading process.env.
 */
loadEnvFile();
export const config = parseEnv(process.env);
