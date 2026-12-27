import { config } from "../config/env.js";
import { log } from "./log.js";
import { RequestError } from "./requestError.js";

/** What a token was made for. The page and the server must name the same one, so a token works for one purpose only. */
export type BotCheckAction = "register" | "password_reset";
export const MAX_BOT_TOKEN = 2048;
const TIMEOUT_MS = 5000;

/** Tests point this at a local server. `settings` is null only outside production, when no keys are configured. */
export const botCheck = {
  url: "https://challenges.cloudflare.com/turnstile/v0/siteverify",
  timeoutMs: TIMEOUT_MS,
  settings: config.turnstile as { siteKey: string; secretKey: string; hostname: string; testKeys: boolean } | null,
};

/** The page answers with a new challenge, because a token can be used only once. */
const refused = () => new RequestError(400, "The security check was not completed or has expired. Please try again.", undefined, { code: "BOT_CHECK" });
const unavailable = () => new RequestError(503, "The security check is not available at the moment. Please try again in a few minutes.", 60, { code: "BOT_CHECK" });

/**
 * Asks Cloudflare whether a person solved the challenge on our own page. Call it before anything that sends an
 * email, and after the limits per address. Nothing is sent when Cloudflare can't answer. The visitor's address is
 * not passed on. Logs name only the kind of failure, never the token.
 */
export async function requireHuman(token: string | undefined, action: BotCheckAction): Promise<void> {
  const { settings } = botCheck;
  if (!settings) {
    if (config.isProduction) throw unavailable();
    return;
  }
  if (!token || token.length > MAX_BOT_TOKEN) throw refused();

  let reply: { success?: unknown; hostname?: unknown; action?: unknown; "error-codes"?: unknown } | null;
  try {
    const response = await fetch(botCheck.url, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret: settings.secretKey, response: token }),
      redirect: "error", signal: AbortSignal.timeout(botCheck.timeoutMs),
    });
    reply = (await response.json()) as typeof reply;
    if (!reply || typeof reply.success !== "boolean") throw new Error();
  } catch (error) {
    log("error", "bot_check_unavailable", { action, reason: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "no valid answer" });
    throw unavailable();
  }

  if (!reply.success) {
    const codes = (Array.isArray(reply["error-codes"]) ? reply["error-codes"] : []).filter((c): c is string => typeof c === "string" && /^[a-z-]{1,40}$/.test(c));
    // These are our fault or Cloudflare's, so the visitor can't solve them by trying the challenge again.
    if (codes.some((c) => ["missing-input-secret", "invalid-input-secret", "bad-request", "internal-error"].includes(c))) {
      log("error", "bot_check_unavailable", { action, reason: codes.join(",") });
      throw unavailable();
    }
    log("warn", "bot_check_refused", { action, reason: codes.join(",") || "unknown" });
    throw refused();
  }
  // Cloudflare's test keys, which production refuses, always answer without an action and with another hostname.
  if (settings.testKeys) return;
  const wrong = reply.hostname !== settings.hostname ? "hostname" : reply.action !== action ? "action" : null;
  if (wrong) {
    log("warn", "bot_check_refused", { action, reason: `wrong ${wrong}` });
    throw refused();
  }
}
