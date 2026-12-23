/** Development seeding is allowed only when every one of these independent checks passes. */
export const DEV_DATABASE = "eventora_dev";
export const DEV_DATABASE_PURPOSE = "eventora local development";
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

/** Checks that need no connection, so a wrong target is refused before it is ever contacted. */
export function seedTargetProblem(env: Record<string, string | undefined>, args: string[]): string | null {
  if (env.NODE_ENV !== "development") return "NODE_ENV must be set explicitly to development";
  if (args.length !== 2 || args[0] !== "--confirm" || args[1] !== DEV_DATABASE) {
    return `confirm the target explicitly: npm run db:seed -- --confirm ${DEV_DATABASE}`;
  }
  let url: URL;
  try { url = new URL(env.DATABASE_URL ?? ""); } catch { return "DATABASE_URL is missing or invalid"; }
  if (url.pathname !== `/${DEV_DATABASE}`) return `DATABASE_URL must name the ${DEV_DATABASE} database`;
  if (!LOOPBACK.includes(url.hostname)) return "the development database must be on this machine";
  return null;
}

/** What the connected server itself reports; a hostname alone proves nothing (tunnels, port forwards). */
export function seedIdentityProblem(row: { name: string; purpose: string | null } | undefined): string | null {
  if (row?.name !== DEV_DATABASE) return "the connected database is not the approved development database";
  if (row.purpose !== DEV_DATABASE_PURPOSE) return "the connected database is not marked as a development database";
  return null;
}
