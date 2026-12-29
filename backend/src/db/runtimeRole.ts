import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * Exactly what the running application may do to each table. Adding a table in a migration
 * without listing it here makes `db:migrate` fail, so access is always a deliberate choice.
 */
export const RUNTIME_PRIVILEGES: Record<string, string> = {
  User: "SELECT, INSERT, UPDATE",
  SignupChallenge: "SELECT, INSERT, UPDATE, DELETE",
  PasswordResetToken: "SELECT, INSERT, UPDATE, DELETE",
  AuthThrottle: "SELECT, INSERT, UPDATE, DELETE",
  Session: "SELECT, INSERT, UPDATE, DELETE",
  // Business records only change state. Nothing in the application deletes them.
  Location: "SELECT, INSERT, UPDATE",
  TimeSlot: "SELECT, INSERT, UPDATE",
  Event: "SELECT, INSERT, UPDATE",
  // Deleted when replaced, or when no event was saved with it.
  EventPhoto: "SELECT, INSERT, UPDATE, DELETE",
  EventComment: "SELECT, INSERT, UPDATE",
  Reservation: "SELECT, INSERT, UPDATE",
  Ticket: "SELECT, INSERT, UPDATE",
  // No longer created. Bookings made by an older version may still have one, which goes with the hold.
  VerificationCode: "SELECT, INSERT, UPDATE, DELETE",
  // Append-only: the application can never rewrite its own history.
  AuditLog: "SELECT, INSERT",
  _prisma_migrations: "",
};

type RoleFacts = { privileged: boolean; canCreate: boolean };

async function roleFacts(db: Pick<PrismaClient, "$queryRaw">, role: string): Promise<RoleFacts | undefined> {
  const [row] = await db.$queryRaw<RoleFacts[]>`
    SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls
        OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'public' AND c.relkind = 'r' AND pg_has_role(r.oid, c.relowner, 'MEMBER')) AS "privileged",
      has_schema_privilege(r.oid, 'public', 'CREATE')
        OR has_database_privilege(r.oid, current_database(), 'CREATE') AS "canCreate"
    FROM pg_roles r WHERE rolname = ${role}`;
  return row;
}

/** Throws unless the role is limited to working with data. */
export async function assertDataOnlyRole(db: Pick<PrismaClient, "$queryRaw">, role?: string): Promise<void> {
  const [{ name }] = role ? [{ name: role }] : await db.$queryRaw<Array<{ name: string }>>`SELECT current_user::text AS name`;
  const facts = await roleFacts(db, name);
  if (!facts) throw new Error("The runtime database role does not exist; run backend/db/provision.sql first");
  if (facts.privileged || facts.canCreate) {
    throw new Error("The runtime database role can administer the database; use the separate eventora_app role");
  }
}

/** The first table that the connected role can't use as the application needs, or null. For the readiness check. */
export async function runtimeAccessProblem(db: Pick<PrismaClient, "$queryRaw">): Promise<string | null> {
  const needed = Object.entries(RUNTIME_PRIVILEGES).flatMap(([name, list]) => list.split(", ").filter(Boolean).map((privilege) => ({ name, privilege })));
  const [missing] = await db.$queryRaw<Array<{ name: string; privilege: string }>>`
    SELECT name, privilege FROM unnest(${needed.map((n) => n.name)}::text[], ${needed.map((n) => n.privilege)}::text[]) AS needed (name, privilege)
    WHERE NOT coalesce(has_table_privilege(to_regclass(format('public.%I', name)), privilege), false) LIMIT 1`;
  return missing ? `No ${missing.privilege} access to table ${missing.name}` : null;
}

/** Replaces the role's table privileges with exactly the list above. Run as the schema owner. */
export async function applyRuntimePrivileges(tx: Prisma.TransactionClient, role: string): Promise<void> {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role)) throw new Error("Unsupported runtime role name");
  const tables = await tx.$queryRaw<Array<{ name: string }>>`
    SELECT tablename::text AS name FROM pg_tables WHERE schemaname = 'public'`;
  const unlisted = tables.map((t) => t.name).filter((name) => !(name in RUNTIME_PRIVILEGES));
  if (unlisted.length) throw new Error(`Add runtime privileges for: ${unlisted.join(", ")} (src/db/runtimeRole.ts)`);

  await tx.$executeRawUnsafe(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "${role}"`);
  for (const { name } of tables) {
    // Both identifiers are safe: the role matched the pattern above and the table is a listed key.
    if (RUNTIME_PRIVILEGES[name]) await tx.$executeRawUnsafe(`GRANT ${RUNTIME_PRIVILEGES[name]} ON "${name}" TO "${role}"`);
  }
}
