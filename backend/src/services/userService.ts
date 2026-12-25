import type { Prisma } from "@prisma/client";
import { auditLog } from "../lib/audit.js";
import { bookingTransaction } from "../lib/bookingTransaction.js";
import { lockActorAndTarget } from "../lib/locks.js";
import { authorize, canManageAccount } from "../lib/policy.js";
import { RequestError } from "../lib/requestError.js";

export async function createVerifiedUser(
  db: Prisma.TransactionClient,
  args: { email: string; passwordHash: string; name: string; role: string },
) {
  return db.user.create({
    data: {
      email: args.email,
      password: args.passwordHash,
      name: args.name,
      role: args.role,
      emailVerifiedAt: new Date(),
    },
    select: { id: true, email: true, name: true, role: true, createdAt: true, emailVerifiedAt: true },
  });
}

/** Deactivates the account, ends all its sessions and records it, or does none of these. */
export async function deactivateUser(userId: string, adminId: string): Promise<void> {
  await bookingTransaction(async (tx) => {
    const { actor, target } = await lockActorAndTarget(tx, adminId, userId);
    if (!target) throw new RequestError(404, "User not found");
    authorize(canManageAccount(actor, target));
    await tx.user.update({ where: { id: userId }, data: { deletedAt: new Date() } });
    await tx.session.deleteMany({ where: { userId } });
    await auditLog("USER_DEACTIVATED", "User", userId, adminId, undefined, tx);
  });
}
