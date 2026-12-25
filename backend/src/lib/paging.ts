import { createHash } from "crypto";
import { z } from "zod";
import { RequestError } from "./requestError.js";

/** The most records that one reply may contain, whatever the list. Comments have their own limit. */
export const MAX_PAGE = 100;

/**
 * Where a page ended: the time that the list is sorted by, and the ID, which decides between equal times.
 * `of` identifies the filters of the list, and is missing for a list without any.
 */
export type Position = { at: Date; id: string; of?: string };
export type Page<T> = { items: T[]; nextCursor: string | null };

const PLACE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) ([\w-]{1,100})(?: ([0-9a-f]{12}))?$/;
const encode = ({ at, id, of }: Position) => Buffer.from(`${at.toISOString()} ${id}${of ? ` ${of}` : ""}`).toString("base64url");

function decode(cursor: string): Position | null {
  const [, time, id, of] = PLACE.exec(Buffer.from(cursor, "base64url").toString("latin1")) ?? [];
  const at = new Date(time ?? NaN);
  const position = { at, id, ...(of && { of }) };
  // Encoding it again must give the same text: no impossible date, stray character or second spelling.
  return !Number.isNaN(at.getTime()) && encode(position) === cursor ? position : null;
}

/**
 * Identifies the filters of a list, for its cursors. Give it only those that are set to something other than their default.
 * Refuses a cursor that belongs to other filters, because continuing there would silently leave records out.
 */
export function sameList(filters: Record<string, string | string[] | undefined>, cursor?: Position): string | undefined {
  const set = Object.entries(filters).filter(([, value]) => value !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
  const of = set.length ? createHash("sha256").update(JSON.stringify(set)).digest("hex").slice(0, 12) : undefined;
  if (cursor && cursor.of !== of) throw new RequestError(400, "cursor: This page belongs to a list with other filters. Start again from the first one.");
  return of;
}

/**
 * The query parameters of a list, for a schema made once per route: making one takes longer than using it. A cursor only says where to continue. Every page applies the filters and
 * permissions of its own request again, so a cursor that someone made up shows nothing they couldn't see anyway.
 */
export const paging = (size: number, maximum = MAX_PAGE) => ({
  limit: z.string().refine((text) => /^[1-9]\d{0,5}$/.test(text) && Number(text) <= maximum, `Use a number from 1 to ${maximum}`).transform(Number).default(size),
  cursor: z.string().transform((text, ctx) => {
    const position = decode(text);
    if (position) return position;
    ctx.addIssue({ code: "custom", message: "This is not a valid page. Start again from the first one." });
    return z.NEVER;
  }).optional(),
});
export type Paging = { limit: number; cursor?: Position };

/**
 * `where`, limited to the rows after a position. The first condition repeats what the others imply, because it
 * is the one that lets PostgreSQL jump to the right place in an index. A first page keeps `where` as it is:
 * Prisma takes noticeably longer to translate conditions inside AND.
 */
export function beyond<Where extends object>(where: Where, field: "startsAt" | "createdAt", order: "asc" | "desc", position?: Position): Where | { AND: [Where, object] } {
  if (!position) return where;
  const [after, from] = order === "asc" ? ["gt", "gte"] : ["lt", "lte"];
  const { at, id } = position;
  return { AND: [where, { [field]: { [from]: at }, OR: [{ [field]: { [after]: at } }, { [field]: at, id: { [after]: id } }] }] };
}

/** One page of rows. Ask the database for `limit + 1`: the extra one only tells whether there is more. `of` comes from `sameList`. */
export function toPage<Row extends { id: string }, T>(rows: Row[], limit: number, at: (row: Row) => Date, present: (row: Row) => T, of?: string): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items: items.map(present), nextCursor: rows.length > limit && last ? encode({ at: at(last), id: last.id, of }) : null };
}
