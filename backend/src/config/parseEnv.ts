import { isIP } from "net";
import { z } from "zod";

/**
 * Pure validation of environment variables. No side effects; callers pass the environment in.
 * Every message below is a fixed string: configuration errors must never contain a value.
 */

export const MIN_SECRET_BYTES = 32;
const TEST_DATABASE = /^eventora_test_[a-z0-9_]+$/;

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
  .string({ error: "is required" })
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
    // Only this computer can connect by default. A container has to listen on 0.0.0.0, behind its own network rules.
    HOST: z.string().default("127.0.0.1").refine((v) => v === "localhost" || isIP(v) > 0, "must be an IP address or localhost"),
    PORT: integer(1, 65535, 3001),
    DATABASE_URL: z.string({ error: "is required" }).refine((v) => {
      const url = parseUrl(v);
      return !!url && ["postgres:", "postgresql:"].includes(url.protocol) && !!url.hostname && !!databaseName(v);
    }, "must be a PostgreSQL URL that includes a host and database name"),
    FRONTEND_URL: z.string().optional(),
    RESERVATION_EXPIRY_MINUTES: integer(1, 1440, 10),
    MAX_UPCOMING_EVENTS_PER_ARTIST: integer(1, 10_000, 20),
    MAX_UPCOMING_EVENTS_PER_VENUE: integer(1, 10_000, 10),
    MAX_NEW_EVENTS_PER_DAY: integer(1, 10_000, 10),
    MAX_DAYS_AHEAD: integer(1, 3650, 365),
    MAX_COMMENTS_PER_10_MINUTES: integer(1, 10_000, 10),
    TRUSTED_PROXIES: integer(0, 3, 0),
    OTP_HMAC_SECRET: secret,
    SIGNUP_EMAILS_PER_DAY: integer(1, 1_000_000, 70),
    EMAIL_PROVIDER: z.enum(["resend", "file", "memory"], { error: "must be resend, file or memory" }).optional(),
    EMAIL_FROM: z.string().regex(/^(?:[^<>"\r\n]+ <[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/,
      "must look like: Name <address@example.com>").optional(),
    RESEND_API_KEY: z.string().optional(),
    RESET_EMAILS_PER_DAY: integer(1, 1_000_000, 20),
    TURNSTILE_SITE_KEY: z.string().optional(),
    TURNSTILE_SECRET_KEY: z.string().optional(),
    TURNSTILE_HOSTNAME: z.string().optional(),
    PRIVACY_CONTACT_EMAIL: z.string().optional(),
  });

/** Cloudflare publishes these keys for tests: 1x000..., 2x000... and 3x000.... They accept or refuse everybody. */
const TURNSTILE_TEST_KEY = /^[123]x0{8}/;
const TURNSTILE_KEY = /^\dx[\w-]{16,120}$/;
/** Addresses that can't receive an answer: reserved for documentation or tests, or not read by anyone. */
const NO_MAILBOX = /^(no-?reply|do-?not-?reply)@|[@.](example|invalid|localhost)$|[@.]example\.(com|net|org)$/i;

export type AppConfig = Readonly<{
  nodeEnv: "development" | "test" | "production";
  isProduction: boolean;
  /** The network address to listen on. */
  host: string;
  port: number;
  databaseUrl: string;
  /** The single browser origin allowed to call the API with credentials. */
  frontendOrigin: string;
  reservationExpiryMinutes: number;
  /** What one account may do, so that nobody can fill every venue or flood the comments. */
  limits: Readonly<{ upcomingEvents: number; upcomingEventsPerVenue: number; newEventsPerDay: number; daysAhead: number; commentsPer10Minutes: number }>;
  /** How many reverse proxies stand between clients and this server. */
  trustedProxies: number;
  otpHmacSecret: string;
  signupEmailsPerDay: number;
  /** Password reset emails for everybody together. */
  resetEmailsPerDay: number;
  /** Cloudflare Turnstile. Null means no bot check, which production refuses. Only the site key may be shown to visitors. */
  turnstile: Readonly<{ siteKey: string; secretKey: string; hostname: string; testKeys: boolean }> | null;
  /** Shown in the privacy notice. Always set in production. */
  privacyContact: string | null;
  email: Readonly<{ provider: "file" | "memory" } | { provider: "resend"; apiKey: string; from: string }>;
}>;

export function parseEnv(source: Record<string, string | undefined>): AppConfig {
  // An empty setting counts as missing, so optional ones use their default.
  const input = Object.fromEntries(
    Object.keys(schema.shape).map((key) => {
      const value = source[key];
      return [key, value?.trim() === "" ? undefined : value];
    }),
  );
  const problems: string[] = [];
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) problems.push(`${issue.path.join(".")} ${issue.message}`);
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

  // Guessing wrong would count every visitor as one client, or let clients forge their address.
  if (production && !source.TRUSTED_PROXIES?.trim()) problems.push("TRUSTED_PROXIES is required in production; use 1 behind Nginx");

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

  // There is no fallback: production must not start while unable to send, or while only pretending to.
  const provider = source.EMAIL_PROVIDER?.trim() || (production ? undefined : source.NODE_ENV === "test" ? "memory" : "file");
  const apiKey = source.RESEND_API_KEY?.trim() ?? "";
  if (production && provider !== "resend") problems.push("EMAIL_PROVIDER must be resend in production");
  if (source.NODE_ENV === "test" && provider !== "memory") problems.push("EMAIL_PROVIDER must be memory when NODE_ENV=test");
  if (!production && source.NODE_ENV !== "test" && provider === "memory") problems.push("EMAIL_PROVIDER=memory is only for tests");
  if (provider === "resend") {
    if (!source.EMAIL_FROM?.trim()) problems.push("EMAIL_FROM is required when EMAIL_PROVIDER=resend");
    if (!/^re_\w{16,}$/.test(apiKey)) problems.push("RESEND_API_KEY must be a Resend API key when EMAIL_PROVIDER=resend");
  }

  const siteKey = source.TURNSTILE_SITE_KEY?.trim() ?? "";
  const secretKey = source.TURNSTILE_SECRET_KEY?.trim() ?? "";
  const testKeys = TURNSTILE_TEST_KEY.test(siteKey) || TURNSTILE_TEST_KEY.test(secretKey);
  const siteHostname = parseUrl(origin ?? "http://localhost:5173")?.hostname ?? "";
  const hostname = source.TURNSTILE_HOSTNAME?.trim() || siteHostname;
  // Without these, robots could make the server send emails. Production never starts unprotected.
  if (production || siteKey || secretKey) {
    for (const [name, value] of [["TURNSTILE_SITE_KEY", siteKey], ["TURNSTILE_SECRET_KEY", secretKey]]) {
      if (!value) problems.push(`${name} is required ${production ? "in production" : "together with the other Turnstile key"}`);
      else if (!TURNSTILE_KEY.test(value)) problems.push(`${name} must be a Cloudflare Turnstile key`);
      else if (production && TURNSTILE_TEST_KEY.test(value)) problems.push(`${name} must not be one of Cloudflare's test keys in production`);
    }
    if (siteKey && siteKey === secretKey) problems.push("TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must be different; the site key is public");
  }
  if (production && hostname !== siteHostname) problems.push("TURNSTILE_HOSTNAME must be the hostname of FRONTEND_URL in production");

  const privacyContact = source.PRIVACY_CONTACT_EMAIL?.trim() ?? "";
  if (production && !privacyContact) problems.push("PRIVACY_CONTACT_EMAIL is required in production; the privacy notice shows it");
  if (privacyContact) {
    const sender = /<([^>]+)>/.exec(source.EMAIL_FROM ?? "")?.[1] ?? source.EMAIL_FROM?.trim();
    if (!/^[^\s<>@"]+@[^\s<>@"]+\.[^\s<>@"]+$/.test(privacyContact)) problems.push("PRIVACY_CONTACT_EMAIL must be a plain email address");
    else if (NO_MAILBOX.test(privacyContact) || privacyContact.toLowerCase() === sender?.toLowerCase()) problems.push("PRIVACY_CONTACT_EMAIL must be a mailbox that somebody reads");
  }

  if (!parsed.success || problems.length) throw new ConfigError(problems);
  const env = parsed.data;

  return Object.freeze({
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === "production",
    host: env.HOST,
    port: env.PORT,
    databaseUrl: env.DATABASE_URL,
    frontendOrigin: origin ?? "http://localhost:5173",
    reservationExpiryMinutes: env.RESERVATION_EXPIRY_MINUTES,
    limits: Object.freeze({
      upcomingEvents: env.MAX_UPCOMING_EVENTS_PER_ARTIST,
      upcomingEventsPerVenue: env.MAX_UPCOMING_EVENTS_PER_VENUE,
      newEventsPerDay: env.MAX_NEW_EVENTS_PER_DAY,
      daysAhead: env.MAX_DAYS_AHEAD,
      commentsPer10Minutes: env.MAX_COMMENTS_PER_10_MINUTES,
    }),
    trustedProxies: env.TRUSTED_PROXIES,
    otpHmacSecret: env.OTP_HMAC_SECRET.trim(),
    signupEmailsPerDay: env.SIGNUP_EMAILS_PER_DAY,
    resetEmailsPerDay: env.RESET_EMAILS_PER_DAY,
    turnstile: siteKey ? Object.freeze({ siteKey, secretKey, hostname, testKeys }) : null,
    privacyContact: privacyContact || null,
    email: Object.freeze(provider === "resend"
      ? { provider, apiKey, from: env.EMAIL_FROM! }
      : { provider: provider as "file" | "memory" }),
  });
}
