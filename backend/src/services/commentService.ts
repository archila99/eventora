import type { Prisma } from "@prisma/client";
import { auditLog } from "../lib/audit.js";
import { bookingTransaction } from "../lib/bookingTransaction.js";
import { lockActor } from "../lib/locks.js";
import { authorize, canComment, canDeleteComment, type EventFacts } from "../lib/policy.js";
import { RequestError } from "../lib/requestError.js";

async function lockComment(tx: Prisma.TransactionClient, eventId: string, id: string) {
  const [comment] = await tx.$queryRaw<Array<{ id: string; userId: string }>>`
    SELECT id, "userId" FROM "EventComment" WHERE id = ${id} AND "eventId" = ${eventId} FOR UPDATE`;
  return comment;
}

export async function createComment(eventId: string, userId: string, input: { content: string; parentId?: string }) {
  return bookingTransaction(async (tx) => {
    const actor = await lockActor(tx, userId);
    // KEY SHARE is what the new row's foreign key takes anyway. It makes cancelling or hiding the event wait.
    const [event] = await tx.$queryRaw<EventFacts[]>`
      SELECT "artistId", status, "startsAt", "hiddenAt", "accountRestrictedAt" FROM "Event" WHERE id = ${eventId} FOR KEY SHARE`;
    if (!event) throw new RequestError(404, "Event not found");
    authorize(canComment(actor, event));
    if (input.parentId) {
      const parent = await lockComment(tx, eventId, input.parentId);
      if (!parent) throw new RequestError(400, "Invalid parent comment");
      if (parent.userId === userId) throw new RequestError(403, "You cannot reply to your own comment");
    }
    const comment = await tx.eventComment.create({
      data: { eventId, userId, content: input.content, parentId: input.parentId ?? null },
      include: { user: { select: { id: true, name: true, role: true } } },
    });
    await auditLog("COMMENT_CREATED", "EventComment", comment.id, userId, { eventId }, tx);
    return comment;
  });
}

export async function deleteComment(eventId: string, commentId: string, userId: string): Promise<void> {
  await bookingTransaction(async (tx) => {
    const actor = await lockActor(tx, userId);
    const comment = await lockComment(tx, eventId, commentId);
    if (!comment) throw new RequestError(404, "Comment not found");
    authorize(canDeleteComment(actor, comment));
    await tx.eventComment.delete({ where: { id: commentId } });
    await auditLog("COMMENT_DELETED", "EventComment", commentId, userId, { eventId }, tx);
  });
}
