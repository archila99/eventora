import bcrypt from "bcryptjs";

const BCRYPT_COST = 10;

/** bcrypt silently ignores everything after 72 bytes, so longer passwords must be refused. */
export const MAX_PASSWORD_BYTES = 72;
export const MIN_PRIVILEGED_PASSWORD_LENGTH = 14;
const PREDICTABLE = ["password", "eventora", "ticketbook", "admin", "qwerty", "letmein", "welcome", "123456"];

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

/** Stricter policy for administrator and seeded accounts. Returns the problem, or null if acceptable. */
export function privilegedPasswordProblem(password: string, email: string): string | null {
  if ([...password].length < MIN_PRIVILEGED_PASSWORD_LENGTH) return `Password must be at least ${MIN_PRIVILEGED_PASSWORD_LENGTH} characters`;
  if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) return `Password must be at most ${MAX_PASSWORD_BYTES} bytes`;
  if (/\p{Cc}/u.test(password)) return "Password must not contain control characters";
  if (new Set(password).size < 8) return "Password must use at least 8 different characters";
  const lower = password.toLowerCase();
  const localPart = email.split("@")[0].toLowerCase();
  if (PREDICTABLE.some((word) => lower.includes(word)) || (localPart.length >= 4 && lower.includes(localPart))) {
    return "Password must not contain common words, the product name or the email name";
  }
  return null;
}
