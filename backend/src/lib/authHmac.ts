import { createHmac, timingSafeEqual } from "crypto";
import { config } from "../config/env.js";

/**
 * Keyed hash for values that are easy to guess, such as six-digit codes and email addresses.
 * Without the key, which is never in the database, a copy of the table reveals nothing.
 * `purpose` keeps a hash made for one use from being accepted for another.
 */
export function authHmac(purpose: string, ...parts: Array<string | number>): string {
  return createHmac("sha256", config.otpHmacSecret).update(JSON.stringify([purpose, ...parts])).digest("hex");
}

export function sameHash(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}
