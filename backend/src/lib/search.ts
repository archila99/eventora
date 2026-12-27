import type { Prisma } from "@prisma/client";
import type { Request } from "express";
import { z } from "zod";
import { MAX_SEARCH, MAX_SEARCH_WORDS } from "../constants.js";
import { RequestError } from "./requestError.js";
import { characters } from "./validation.js";

/** What someone typed into a search field, as separate words in lower case. Nothing but spaces counts as no search. */
export const searchWords = z.string().trim().check(characters(0, MAX_SEARCH))
  .transform((text) => [...new Set(text.toLowerCase().split(/\s+/).filter(Boolean))])
  .refine((words) => words.length <= MAX_SEARCH_WORDS, `Use at most ${MAX_SEARCH_WORDS} words`)
  .transform((words) => (words.length ? words : undefined)).optional();

/**
 * What an administrator searches for, which is often somebody's name or email address. It comes in a header, encoded like a part of
 * an address, because Nginx writes whole addresses to its error log. A search in the address is refused, so that this can't be forgotten.
 */
export function privateSearch(req: Request): string | undefined {
  if (req.query.search !== undefined) throw new RequestError(400, "search: Send this in the X-Search header, not in the address");
  const sent = req.get("X-Search");
  if (!sent) return undefined;
  let text: string;
  try { text = decodeURIComponent(sent); } catch { throw new RequestError(400, "search: Invalid encoding"); }
  // PostgreSQL can't store or compare it.
  if (text.includes("\0")) throw new RequestError(400, "search: Invalid character");
  return text;
}

/** Prisma sends the text as a parameter, but leaves the wildcards of LIKE to us: "100%" has to mean just that. */
const contains = (word: string): Prisma.StringFilter => ({ contains: word.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" });

/** Every word has to occur in one of the fields, not necessarily all in the same. Compare IDs with `word`, which matches only a whole one. */
export const matching = <Where>(words: string[] | undefined, fields: (text: Prisma.StringFilter, word: string) => Where[]): { AND?: Array<{ OR: Where[] }> } =>
  words ? { AND: words.map((word) => ({ OR: fields(contains(word), word) })) } : {};
