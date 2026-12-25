import { z } from "zod";

/** The most records that one reply may contain, whatever the list. Comments have their own limit. */
export const MAX_PAGE = 100;

/** Where a page ended: the time that the list is sorted by, and the ID, which decides between equal times. */
export type Position = { at: Date; id: string };
export type Page<T> = { items: T[]; nextCursor: string | null };

const PLACE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) ([\w-]{1,100})$/;
const encode = ({ at, id }: Position) => Buffer.from(`${at.toISOString()} ${id}`).toString("base64url");

function decode(cursor: string): Position | null {
  const [, time, id] = PLACE.exec(Buffer.from(cursor, "base64url").toString("latin1")) ?? [];
  const at = new Date(time ?? NaN);
  // Encoding it again must give the same text: no impossible date, stray character or second spelling.
  return !Number.isNaN(at.getTime()) && encode({ at, id }) === cursor ? { at, id } : null;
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

/** One page of rows. Ask the database for `limit + 1`: the extra one only tells whether there is more. */
export function toPage<Row extends { id: string }, T>(rows: Row[], limit: number, at: (row: Row) => Date, present: (row: Row) => T): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items: items.map(present), nextCursor: rows.length > limit && last ? encode({ at: at(last), id: last.id }) : null };
}
