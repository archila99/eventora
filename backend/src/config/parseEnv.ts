import { z } from "zod";

/**
 * Pure validation of environment variables. No side effects; callers pass the environment in.
 * Every message below is a fixed string: configuration errors must never contain a value.
 */

export const MIN_SECRET_BYTES = 32;
const TEST_DATABASE = /^eventora_test_[a-z0-9_]+$/;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Fragments of template or guessable secrets, compared after removing case and punctuation. */
const PLACEHOLDER_FRAGMENTS = [
  "changeme", "changethis", "replaceme", "replacewith", "placeholder", "example",
  "secret", "password", "yourown", "yourjwt", "insertyour", "generatewith",
];

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

export function looksLikePlaceholder(value: string): boolean {
  const normalised = value.toLowerCase().replace(/[^a-z0-9]/g, "");
  return PLACEHOLDER_FRAGMENTS.some((fragment) => normalised.includes(fragment));
}

/**
 * Length is a floor, not proof of strength: 32 predictable bytes still pass.
 * Secrets must come from a cryptographic generator, e.g. `openssl rand -base64 48`.
 */
const secret = z
  .string({ required_error: "is required" })
  .superRefine((value, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (!value.trim()) return fail("must not be empty");
    if (looksLikePlaceholder(value)) return fail("looks like a placeholder; generate a random value");
    if (Buffer.byteLength(value.trim(), "utf8") < MIN_SECRET_BYTES) return fail(`must be at least ${MIN_SECRET_BYTES} bytes`);
  });

function integer(min: number, max: number, fallback: number) {
  const message = `must be a whole number from ${min} to ${max}`;
  return z
    .string()
    .default(String(fallback))
    .refine((v) => /^\d{1,9}$/.test(v) && Number(v) >= min && Number(v) <= max, message)
    .transform(Number);
}

function duration(min: number, max: number, fallback: string, range: string) {
  const units: Record<string, number> = { s: SECOND, m: MINUTE, h: HOUR, d: DAY };
  const toMs = (v: string) => {
    const match = /^(\d{1,9})([smhd])$/.exec(v);
    return match ? Number(match[1]) * units[match[2]] : NaN;
  };
  return z
    .string()
    .default(fallback)
    .refine((v) => toMs(v) >= min && toMs(v) <= max, `must be a duration such as ${fallback}, ${range}`)
    .transform(toMs);
}

function parseUrl(value: string): URL | undefined {
  try { return new URL(value); } catch { return undefined; }
}

export function databaseName(url: string): string {
  const parsed = parseUrl(url);
  try { return parsed ? decodeURIComponent(parsed.pathname.slice(1)) : ""; } catch { return ""; }
}

const schema = z
  .object({
    NODE_ENV: z
      .string()
      .default("development")
      .refine((v): v is "development" | "test" | "production" => ["development", "test", "production"].includes(v),
        "must be development, test or production"),
    PORT: integer(1, 65535, 3001),
    DATABASE_URL: z.string({ required_error: "is required" }).refine((v) => {
      const url = parseUrl(v);
      return !!url && ["postgres:", "postgresql:"].includes(url.protocol) && !!url.hostname && !!databaseName(v);
    }, "must be a PostgreSQL URL that includes a host and database name"),
    FRONTEND_URL: z.string().optional(),
    JWT_ACCESS_SECRET: secret,
    JWT_REFRESH_SECRET: secret,
    ACCESS_TOKEN_EXPIRES_IN: duration(MINUTE, DAY, "15m", "from 1m to 24h"),
    REFRESH_TOKEN_EXPIRES_IN: duration(HOUR, 90 * DAY, "7d", "from 1h to 90d"),
    RESERVATION_EXPIRY_MINUTES: integer(1, 1440, 10),
  });

export type AppConfig = Readonly<{
  nodeEnv: "development" | "test" | "production";
  isProduction: boolean;
  port: number;
  databaseUrl: string;
  /** The single browser origin allowed to call the API with credentials. */
  frontendOrigin: string;
  accessTokenSecret: string;
  refreshTokenSecret: string;
  accessTokenTtlMs: number;
  refreshTokenTtlMs: number;
  reservationExpiryMinutes: number;
}>;

export function parseEnv(source: Record<string, string | undefined>): AppConfig {
  // An empty optional setting means "use the default"; empty secrets are reported as empty.
  const input = Object.fromEntries(
    Object.keys(schema.shape).map((key) => {
      const value = source[key];
      return [key, value?.trim() === "" && !key.startsWith("JWT_") ? undefined : value];
    }),
  );
  const problems: string[] = [];
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) problems.push(`${issue.path.join(".")} ${issue.message}`);
  }

  const access = source.JWT_ACCESS_SECRET?.trim();
  if (access && access === source.JWT_REFRESH_SECRET?.trim()) {
    problems.push("JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET");
  }
  if (!source.JWT_ACCESS_SECRET || !source.JWT_REFRESH_SECRET) {
    const legacy = ["ACCESS_TOKEN_SECRET", "REFRESH_TOKEN_SECRET", "JWT_SECRET"].filter((name) => source[name]);
    if (legacy.length) problems.push(`${legacy.join(", ")} no longer supported; set JWT_ACCESS_SECRET and JWT_REFRESH_SECRET`);
  }

  const production = source.NODE_ENV === "production";
  const origin = source.FRONTEND_URL?.trim() || undefined;
  if (production && !origin) problems.push("FRONTEND_URL is required in production");
  if (origin) {
    const url = parseUrl(origin);
    const allowed = production ? ["https:"] : ["https:", "http:"];
    if (!url || !allowed.includes(url.protocol) || url.origin !== origin) {
      problems.push(`FRONTEND_URL must be an exact ${production ? "https" : "http(s)"} origin with no path or trailing slash`);
    }
  }

  const database = databaseName(source.DATABASE_URL ?? "");
  if (source.NODE_ENV === "test" && database && !TEST_DATABASE.test(database)) {
    problems.push("DATABASE_URL must name an eventora_test_* database when NODE_ENV=test");
  }
  if (production && /^eventora_(dev|test)(_|$)/.test(database)) {
    problems.push("DATABASE_URL must not name a development or test database in production");
  }
  if (production) {
    const password = parseUrl(source.DATABASE_URL ?? "")?.password ?? "";
    if (!password || looksLikePlaceholder(password)) {
      problems.push("DATABASE_URL must contain a non-placeholder password in production");
    }
  }

  if (!parsed.success || problems.length) throw new ConfigError(problems);
  const env = parsed.data;
  if (env.REFRESH_TOKEN_EXPIRES_IN <= env.ACCESS_TOKEN_EXPIRES_IN) {
    throw new ConfigError(["REFRESH_TOKEN_EXPIRES_IN must be longer than ACCESS_TOKEN_EXPIRES_IN"]);
  }

  return Object.freeze({
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === "production",
    port: env.PORT,
    databaseUrl: env.DATABASE_URL,
    frontendOrigin: origin ?? "http://localhost:5173",
    accessTokenSecret: env.JWT_ACCESS_SECRET.trim(),
    refreshTokenSecret: env.JWT_REFRESH_SECRET.trim(),
    accessTokenTtlMs: env.ACCESS_TOKEN_EXPIRES_IN,
    refreshTokenTtlMs: env.REFRESH_TOKEN_EXPIRES_IN,
    reservationExpiryMinutes: env.RESERVATION_EXPIRY_MINUTES,
  });
}
