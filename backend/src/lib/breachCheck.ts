import { createHash } from "crypto";
import { config } from "../config/env.js";
import { passwordProblem } from "./password.js";

/** Tests point this at a local server; without an address, no check is made. */
export const breachService = { url: config.nodeEnv === "test" ? null : "https://api.pwnedpasswords.com/range/" as string | null };

/**
 * Asks Have I Been Pwned whether a password has appeared in a known leak. Only the first five
 * characters of its SHA-1 hash are sent, which thousands of passwords share. If the service can't
 * answer, the password is accepted: signing up must not depend on someone else's server.
 */
export async function isBreached(password: string): Promise<boolean> {
  if (!breachService.url) return false;
  const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
  try {
    const response = await fetch(breachService.url + hash.slice(0, 5), { headers: { "Add-Padding": "true" }, signal: AbortSignal.timeout(2000) });
    if (!response.ok) throw new Error();
    // Padding entries have a count of zero.
    return (await response.text()).split("\n").some((line) => {
      const [suffix, count] = line.trim().split(":");
      return suffix === hash.slice(5) && Number(count) > 0;
    });
  } catch {
    console.error("[password] leak check unavailable; the other rules still applied");
    return false;
  }
}

/** Every rule, including the leak check. Call it only after any limit on attempts. */
export async function newPasswordProblem(password: string, email: string): Promise<string | null> {
  return passwordProblem(password, email) ?? ((await isBreached(password)) ? "This password has appeared in a data leak. Please choose another" : null);
}
