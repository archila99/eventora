import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { auditLog } from "../lib/audit.js";
import { emailAddress } from "../lib/emailAddress.js";
import { newPasswordProblem } from "../lib/breachCheck.js";
import { hashPassword } from "../lib/password.js";
import { characters } from "../lib/validation.js";
import { Role } from "../types.js";

/** Messages are safe to show an operator: they never contain a password or hash. */
export class AdminProvisioningError extends Error {}

/** Arbitrary constant identifying the "initial administrator" advisory lock. */
const ADMIN_PROVISIONING_LOCK = 7_203_114_501;

/**
 * Creates the first administrator. Reachable only from the operator CLI, never from a route.
 * There is deliberately no override: once any ADMIN row exists, this always refuses.
 */
export async function createInitialAdmin(input: { email: string; name: string; password: string }) {
  const email = emailAddress.safeParse(input.email.trim());
  if (!email.success) throw new AdminProvisioningError("Email address is not valid");
  const name = z.string().trim().check(characters(1, 100)).safeParse(input.name);
  if (!name.success) throw new AdminProvisioningError("Name must be 1 to 100 characters");
  const problem = await newPasswordProblem(input.password, email.data);
  if (problem) throw new AdminProvisioningError(problem);

  // Hash before the transaction: it is slow and needs no lock.
  const password = await hashPassword(input.password);

  return prisma.$transaction(async (tx) => {
    // Serialises concurrent runs. The checks below then see any administrator the winner committed.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADMIN_PROVISIONING_LOCK}::bigint)`;
    if (await tx.user.findFirst({ where: { role: Role.ADMIN }, select: { id: true } })) {
      throw new AdminProvisioningError("An administrator already exists; refusing to create another");
    }
    if (await tx.user.findUnique({ where: { email: email.data }, select: { id: true } })) {
      throw new AdminProvisioningError("That email address already belongs to an account");
    }
    const admin = await tx.user.create({
      // The operator vouches for this address, so it is marked verified.
      data: { email: email.data, name: name.data, password, role: Role.ADMIN, emailVerifiedAt: new Date() },
      select: { id: true, email: true, name: true },
    });
    await auditLog("ADMIN_PROVISIONED", "User", admin.id, admin.id, { source: "operator-cli" }, tx);
    return admin;
  });
}
