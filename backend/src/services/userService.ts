import type { Prisma } from "@prisma/client";
import { auditLog } from "../lib/audit.js";
import { prisma } from "../lib/prisma.js";
import { Role } from "../types.js";
import { lockUser } from "./sessionService.js";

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
export async function deactivateUser(userId: string, adminId: string): Promise<"NOT_FOUND" | "IS_ADMIN" | null> {
  return prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user) return "NOT_FOUND";
    if (user.role === Role.ADMIN) return "IS_ADMIN";
    await tx.user.update({ where: { id: userId }, data: { deletedAt: new Date() } });
    await tx.session.deleteMany({ where: { userId } });
    await auditLog("USER_DEACTIVATED", "User", userId, adminId, undefined, tx);
    return null;
  });
}
