import { randomBytes, scrypt, timingSafeEqual } from "crypto";
import bcrypt from "bcryptjs";
import { RequestError } from "./requestError.js";

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

// One of the equivalent settings recommended by the OWASP Password Storage Cheat Sheet.
// Each hash needs about 32 MB of memory while it runs.
const COST = { ln: 15, r: 8, p: 3 };
const FORMAT = /^\$scrypt\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

// Node runs these on four shared threads that also read files and look up host names, so never
// use them all. A long queue would only keep people waiting for an answer they will give up on.
const MAX_RUNNING = 3;
const MAX_WAITING = 60;
let running = 0;
const waiting: Array<() => void> = [];

async function derive(password: string, salt: Buffer, { ln, r, p }: typeof COST, length: number): Promise<Buffer> {
  if (running >= MAX_RUNNING) {
    if (waiting.length >= MAX_WAITING) throw new RequestError(503, "The server is busy. Please try again.", 5);
    // The finishing hash hands its place over directly, so `running` doesn't change.
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running++;
  }
  try {
    return await new Promise((resolve, reject) => {
      const N = 2 ** ln;
      // The same accented letter can be typed as one character or two, depending on the device.
      scrypt(password.normalize("NFC"), salt, length, { N, r, p, maxmem: 256 * N * r }, (error, key) => (error ? reject(error) : resolve(key)));
    });
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

const encode = (bytes: Buffer) => bytes.toString("base64").replace(/=+$/, "");

/** The settings are stored with each hash, so they can be raised later without breaking old ones. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST, 32);
  return `$scrypt$ln=${COST.ln},r=${COST.r},p=${COST.p}$${encode(salt)}$${encode(key)}`;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const parts = FORMAT.exec(hash);
  // Accounts from before scrypt; replaced at their next login.
  if (!parts) return bcrypt.compare(password, hash);
  const expected = Buffer.from(parts[5], "base64");
  const actual = await derive(password, Buffer.from(parts[4], "base64"), { ln: Number(parts[1]), r: Number(parts[2]), p: Number(parts[3]) }, expected.length);
  return timingSafeEqual(actual, expected);
}

export function needsRehash(hash: string): boolean {
  return !hash.startsWith(`$scrypt$ln=${COST.ln},r=${COST.r},p=${COST.p}$`);
}

const PREDICTABLE = ["password", "passwort", "eventora", "ticketbook", "administrator", "admin", "qwertyuiop", "qwerty", "asdfghjkl", "asdf",
  "zxcvbnm", "letmein", "welcome", "iloveyou", "changeme", "secret", "login"];

/** Removes runs of three or more equal, rising or falling characters, such as "aaaa" and "4321". */
function withoutRuns(value: string): string {
  const chars = [...value];
  const step = (i: number) => chars[i + 1].codePointAt(0)! - chars[i].codePointAt(0)!;
  let result = "";
  for (let i = 0; i < chars.length;) {
    let end = i + 1;
    if (end < chars.length && Math.abs(step(i)) <= 1) while (end + 1 < chars.length && step(end) === step(i)) end++;
    else end = i;
    if (end - i >= 2) i = end + 1;
    else result += chars[i++];
  }
  return result;
}

/** The rule for every new password; returns the problem, or null. */
export function passwordProblem(password: string, email: string): string | null {
  const length = [...password].length;
  if (length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  if (length > MAX_PASSWORD_LENGTH) return `Password must be at most ${MAX_PASSWORD_LENGTH} characters`;
  if (/\p{Cc}/u.test(password)) return "Password must not contain control characters";
  if (!/\p{Nd}/u.test(password)) return "Password must contain a number";
  if (!/[^\p{L}\p{M}\p{N}\s]/u.test(password)) return "Password must contain a special character, such as ! or #";
  // The rules above also accept Password1!. Refuse a password that is little more than a known word,
  // the email address or a run of characters.
  let rest = password.toLowerCase();
  const localPart = email.split("@")[0].toLowerCase();
  for (const word of [email.toLowerCase(), ...(localPart.length >= 4 ? [localPart] : []), ...PREDICTABLE]) rest = rest.replaceAll(word, "");
  if ([...withoutRuns(rest).replace(/\s/g, "")].length < 3) return "Password is too easy to guess. Please choose a less common one";
  return null;
}
