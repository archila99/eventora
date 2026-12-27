import type { Prisma } from "@prisma/client";
import { MAX_COMMENT_DEPTH } from "../constants.js";
import { auditLog } from "../lib/audit.js";
import { bookingTransaction, databaseNow } from "../lib/bookingTransaction.js";
import { lockActor } from "../lib/locks.js";
import { beyond, toPage, type Paging } from "../lib/paging.js";
import { authorize, canComment, canHideComment, canReply, canRestoreComment, canWithdrawComment, type Actor, type EventFacts } from "../lib/policy.js";
import { prisma } from "../lib/prisma.js";
import { RequestError } from "../lib/requestError.js";
import { Role } from "../types.js";
import { enforce, LIMITS } from "./throttleService.js";

type CommentRow = { id: string; eventId: string; userId: string; withdrawnAt: Date | null; hiddenAt: Date | null; textDeleted: boolean };

const shown = {
  id: true, eventId: true, parentId: true, content: true, createdAt: true, withdrawnAt: true, hiddenAt: true, hiddenReason: true,
  user: { select: { id: true, name: true, role: true } },
} satisfies Prisma.EventCommentSelect;

/**
 * A comment as one person may see it. Withdrawn text goes to nobody, not even administrators. Hidden text
 * goes to its author, with the reason, and to administrators. Everyone else gets an empty place in the
 * conversation, so that the replies still make sense. The text of both is emptied after 90 days: see retentionService.
 */
function present(comment: Prisma.EventCommentGetPayload<{ select: typeof shown }>, viewer: Actor | null) {
  const { id, eventId, parentId, createdAt, content, user, hiddenReason } = comment;
  const mine = user.id === viewer?.id;
  const place = { id, eventId, parentId, createdAt, mine };
  if (comment.withdrawnAt) return { ...place, state: "WITHDRAWN" as const, content: null, user: null };
  if (!comment.hiddenAt) return { ...place, state: "VISIBLE" as const, content, user };
  return mine || viewer?.role === Role.ADMIN
    ? { ...place, state: "HIDDEN" as const, content: content || null, user, hiddenReason }
    : { ...place, state: "HIDDEN" as const, content: null, user: null };
}

/**
 * One page of comments, latest first. A reply comes before the comment it answers, which may be on a later
 * page. The caller has checked that this person may see the event.
 */
export async function commentsFor(viewer: Actor | null, eventId: string, { limit, cursor }: Paging) {
  const list = await prisma.eventComment.findMany({
    where: beyond({ eventId }, "createdAt", "desc", cursor), select: shown, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1,
  });
  return toPage(list, limit, (c) => c.createdAt, (comment) => present(comment, viewer));
}

async function lockComment(tx: Prisma.TransactionClient, id: string): Promise<CommentRow> {
  const [comment] = await tx.$queryRaw<CommentRow[]>`
    SELECT id, "eventId", "userId", "withdrawnAt", "hiddenAt", content = '' AS "textDeleted" FROM "EventComment" WHERE id = ${id} FOR NO KEY UPDATE`;
  if (!comment) throw new RequestError(404, "Comment not found");
  return comment;
}

/** How many comments are above and including this one. Parents never change, so no lock is needed. */
async function depthOf(tx: Prisma.TransactionClient, id: string): Promise<number> {
  const [{ depth }] = await tx.$queryRaw<Array<{ depth: bigint }>>`
    WITH RECURSIVE thread AS (
      SELECT id, "parentId" FROM "EventComment" WHERE id = ${id}
      UNION SELECT c.id, c."parentId" FROM "EventComment" c JOIN thread t ON c.id = t."parentId"
    ) SELECT count(*) AS depth FROM thread`;
  return Number(depth);
}

export async function createComment(eventId: string, userId: string, input: { content: string; parentId?: string }) {
  // Counted before the transaction, so attempts that fail count too and a rollback takes none back.
  await enforce(LIMITS.comments, userId);
  return bookingTransaction(async (tx) => {
    const actor = await lockActor(tx, userId);
    // KEY SHARE is what the new row's foreign key takes anyway. It makes cancelling or hiding the event wait.
    const [event] = await tx.$queryRaw<EventFacts[]>`
      SELECT "artistId", status, "startsAt", "hiddenAt", "accountRestrictedAt" FROM "Event" WHERE id = ${eventId} FOR KEY SHARE`;
    if (!event) throw new RequestError(404, "Event not found");
    authorize(canComment(actor, event));
    if (input.parentId) {
      // SHARE: others can reply too, but the comment can't be withdrawn or hidden until this one is saved.
      const [parent] = await tx.$queryRaw<Array<Omit<CommentRow, "textDeleted">>>`
        SELECT id, "eventId", "userId", "withdrawnAt", "hiddenAt" FROM "EventComment" WHERE id = ${input.parentId} FOR SHARE`;
      if (parent?.eventId !== eventId) throw new RequestError(400, "Invalid parent comment");
      authorize(canReply(actor, parent));
      if (await depthOf(tx, parent.id) >= MAX_COMMENT_DEPTH) throw new RequestError(409, "This conversation can't be nested any deeper. Reply to an earlier comment.");
    }
    const comment = await tx.eventComment.create({ data: { eventId, userId, content: input.content, parentId: input.parentId ?? null }, select: shown });
    await auditLog("COMMENT_CREATED", "EventComment", comment.id, userId, { eventId }, tx);
    return present(comment, actor);
  });
}

/** The author takes their comment back. It keeps its place, so that replies survive. This is final. */
export async function withdrawComment(eventId: string, commentId: string, userId: string): Promise<void> {
  await bookingTransaction(async (tx) => {
    const actor = await lockActor(tx, userId);
    const comment = await lockComment(tx, commentId);
    if (comment.eventId !== eventId) throw new RequestError(404, "Comment not found");
    authorize(canWithdrawComment(actor, comment));
    await tx.eventComment.update({ where: { id: commentId }, data: { withdrawnAt: await databaseNow(tx) } });
    await auditLog("COMMENT_WITHDRAWN", "EventComment", commentId, userId, { eventId }, tx);
  });
}

/** Moderation. The audit log records the reason and whose comment it was, but never the text itself. */
export async function hideComment(commentId: string, adminId: string, reason: string): Promise<void> {
  await bookingTransaction(async (tx) => {
    const actor = await lockActor(tx, adminId);
    const comment = await lockComment(tx, commentId);
    authorize(canHideComment(actor, comment));
    await tx.eventComment.update({ where: { id: commentId }, data: { hiddenAt: await databaseNow(tx), hiddenById: adminId, hiddenReason: reason } });
    await auditLog("COMMENT_HIDDEN", "EventComment", commentId, adminId, { reason, eventId: comment.eventId, authorId: comment.userId }, tx);
  });
}

export async function restoreComment(commentId: string, adminId: string, reason: string): Promise<void> {
  await bookingTransaction(async (tx) => {
    const actor = await lockActor(tx, adminId);
    const comment = await lockComment(tx, commentId);
    authorize(canRestoreComment(actor, comment));
    await tx.eventComment.update({ where: { id: commentId }, data: { hiddenAt: null, hiddenById: null, hiddenReason: null } });
    await auditLog("COMMENT_RESTORED", "EventComment", commentId, adminId, { reason, eventId: comment.eventId, authorId: comment.userId }, tx);
  });
}
