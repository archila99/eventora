/** Longer than any normal query takes, and shorter than a visitor waits. */
const SERVER_LIMITS = {
  statement_timeout: 10_000,
  // Bookings set a shorter one of 2 seconds themselves. This covers everything else, such as signing in.
  lock_timeout: 5_000,
  // Frees the locks of a process that froze in the middle of a transaction. Transactions may take 10 seconds.
  idle_in_transaction_session_timeout: 15_000,
};

/** In seconds, for Prisma. A dead network gives no answer at all, so PostgreSQL's own limits can't help then. */
const CLIENT_LIMITS = { connect_timeout: 5, pool_timeout: 10, socket_timeout: 20, connection_limit: 15 };

/** Adds limits to the application's connection, so that no request waits for the database for ever. Settings already in the address win. */
export function withLimits(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  for (const [name, value] of Object.entries(CLIENT_LIMITS)) if (!url.searchParams.has(name)) url.searchParams.set(name, String(value));
  const own = url.searchParams.get("options") ?? "";
  const added = Object.entries(SERVER_LIMITS).filter(([name]) => !own.includes(name)).map(([name, value]) => `-c ${name}=${value}`);
  url.searchParams.set("options", [own, ...added].filter(Boolean).join(" "));
  // Prisma reads "+" literally instead of as a space.
  return url.href.replace(/\+/g, "%20");
}
