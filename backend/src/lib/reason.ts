import { z } from "zod";
import { RequestError } from "./requestError.js";
import { characters } from "./validation.js";

const schema = z.object({ reason: z.string().trim().check(characters(5, 500)) });

/** The explanation required for changes that affect other people. It is kept, and shown to those people. */
export function parseReason(body: unknown): string {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new RequestError(400, "Give a reason of 5 to 500 characters");
  return parsed.data.reason;
}
