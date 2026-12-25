import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { MAX_SEARCH, MAX_SEARCH_WORDS } from "../constants.js";
import { characters } from "./validation.js";

/** What someone typed into a search field, as separate words in lower case. Nothing but spaces counts as no search. */
export const searchWords = z.string().trim().check(characters(0, MAX_SEARCH))
  .transform((text) => [...new Set(text.toLowerCase().split(/\s+/).filter(Boolean))])
  .refine((words) => words.length <= MAX_SEARCH_WORDS, `Use at most ${MAX_SEARCH_WORDS} words`)
  .transform((words) => (words.length ? words : undefined)).optional();

/** Prisma sends the text as a parameter, but leaves the wildcards of LIKE to us: "100%" has to mean just that. */
const contains = (word: string): Prisma.StringFilter => ({ contains: word.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" });

/** Every word has to occur in one of the fields, not necessarily all in the same. Compare IDs with `word`, which matches only a whole one. */
export const matching = <Where>(words: string[] | undefined, fields: (text: Prisma.StringFilter, word: string) => Where[]): { AND?: Array<{ OR: Where[] }> } =>
  words ? { AND: words.map((word) => ({ OR: fields(contains(word), word) })) } : {};
