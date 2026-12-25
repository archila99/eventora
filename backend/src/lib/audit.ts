import type { Prisma } from "@prisma/client";

/**
 * Records a change. `db` has no default on purpose: pass the transaction that makes the change, so
 * that neither can be saved without the other. Never put secrets or the text of comments in `details`.
 */
export async function auditLog(
  action: string,
  entityType: string,
  entityId: string,
  userId: string | null,
  details: Prisma.InputJsonObject | undefined,
  db: Pick<Prisma.TransactionClient, "auditLog">,
) {
  await db.auditLog.create({
    data: { action, entityType, entityId, userId, details: details && JSON.stringify(details) },
  });
}
