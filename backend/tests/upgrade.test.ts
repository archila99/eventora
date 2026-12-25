/** Rehearses the real upgrade: a filled Phase 2 database, the real migration command and roles, then the real server. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { hashSessionToken } from '../src/services/sessionService.js';
import { dateIn, ORIGIN, verifyDatabase } from './helpers.js';

const LAST_OF_PHASE_2 = '20261224160000_drop_unused_auth_tables';
const id = randomBytes(4).toString('hex'); const database = `eventora_test_upgrade_${id}`;
const [owner, app] = [`eventora_test_owner_${id}`, `eventora_test_app_${id}`]; const password = randomBytes(16).toString('hex');
const url = (role: string) => { const u = new URL(process.env.TEST_DATABASE_URL!); u.username = role; u.password = password; u.pathname = `/${database}`; return u.href; };
const old = mkdtempSync(path.join(tmpdir(), 'eventora-test-phase2-'));
const node = (args: string[], databaseUrl: string) => spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 60_000, env: { ...process.env, DATABASE_URL: databaseUrl, MIGRATION_DATABASE_URL: url(owner) } });
const prismaCli = (...args: string[]) => node(['node_modules/prisma/build/index.js', ...args], url(owner));
const migrate = () => node(['--import', 'tsx', 'src/cli/migrate.ts'], url(app));
let db: PrismaClient;

before(async () => {
  await verifyDatabase();
  for (const role of [owner, app]) await prisma.$executeRawUnsafe(`CREATE ROLE "${role}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${password}'`);
  await prisma.$executeRawUnsafe(`CREATE DATABASE "${database}" OWNER "${owner}"`);
  mkdirSync(path.join(old, 'migrations')); cpSync('prisma/schema.prisma', path.join(old, 'schema.prisma')); cpSync('prisma/migrations/migration_lock.toml', path.join(old, 'migrations/migration_lock.toml'));
  for (const name of readdirSync('prisma/migrations').filter(n => /^\d/.test(n) && n <= LAST_OF_PHASE_2)) cpSync(`prisma/migrations/${name}`, path.join(old, 'migrations', name), { recursive: true });
  db = new PrismaClient({ datasources: { db: { url: url(owner) } } });
  // As in db/provision.sql.
  const adminUrl = new URL(process.env.TEST_DATABASE_URL!); adminUrl.pathname = `/${database}`;
  const admin = new PrismaClient({ datasources: { db: { url: adminUrl.href } } });
  try {
    for (const sql of [`ALTER SCHEMA public OWNER TO "${owner}"`, 'REVOKE ALL ON SCHEMA public FROM PUBLIC', `GRANT USAGE ON SCHEMA public TO "${app}"`]) await admin.$executeRawUnsafe(sql);
  } finally { await admin.$disconnect(); }
});
after(async () => {
  await db?.$disconnect(); rmSync(old, { recursive: true, force: true });
  await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  for (const role of [app, owner]) await prisma.$executeRawUnsafe(`DROP ROLE IF EXISTS "${role}"`);
  await prisma.$disconnect();
});

const TABLES = ['User', 'Session', 'Location', 'TimeSlot', 'Event', 'EventComment', 'Reservation', 'Ticket', 'AuditLog'];
/** Every value of every column that existed before the upgrade. */
async function contents(columns: Record<string, string[]>) {
  const all: Record<string, unknown> = {};
  for (const table of TABLES) all[table] = await db.$queryRawUnsafe(`SELECT ${columns[table].map(c => `"${c}"::text`).join(', ')} FROM "${table}" ORDER BY id`);
  return all;
}
async function columnsNow() {
  const rows = await db.$queryRaw<Array<{ table: string; column: string }>>`SELECT table_name::text AS "table", column_name::text AS "column" FROM information_schema.columns WHERE table_schema = 'public' ORDER BY ordinal_position`;
  return Object.fromEntries(TABLES.map(t => [t, rows.filter(r => r.table === t).map(r => r.column)]));
}

test('a filled Phase 2 database upgrades without losing or changing anything, and the application runs on it', { timeout: 110_000 }, async () => {
  const first = prismaCli('migrate', 'deploy', '--schema', path.join(old, 'schema.prisma')); assert.equal(first.status, 0, first.stderr);
  const day = dateIn(30); const token = randomBytes(32).toString('base64url');
  const person = (key: string, role: string, deleted = 'NULL') => `('${key}', '${key}@example.invalid', 'unused', '${key}', '${role}', now(), ${deleted}, now(), now())`;
  for (const sql of [
    `INSERT INTO "User" (id, email, password, name, role, "emailVerifiedAt", "deletedAt", "createdAt", "updatedAt") VALUES
      ${person('artist', 'ARTIST')}, ${person('gone', 'ARTIST', 'now()')}, ${person('admin', 'ADMIN')}, ${person('buyer', 'USER')}, ${person('holder', 'USER')}`,
    `INSERT INTO "Session" (id, "userId", "tokenHash") VALUES ('session', 'buyer', '${hashSessionToken(token)}')`,
    `INSERT INTO "Location" (id, name, "maxCapacity", "updatedAt") VALUES ('hall', 'Hall', 100, now()), ('club', 'Club', 50, now())`,
    `INSERT INTO "TimeSlot" (id, name, "startTime", "endTime", "updatedAt") VALUES ('day', 'Afternoon', '13:00', '17:00', now()), ('night', 'Night', '22:00', '02:00', now()), ('late', 'Late', '16:00', '20:00', now())`,
    `INSERT INTO "Event" (id, "artistId", "locationId", "timeSlotId", date, capacity, status, title, "updatedAt") VALUES
      ('upcoming', 'artist', 'hall', 'day', '${day}', 10, 'APPROVED', 'Upcoming', now()), ('summer', 'artist', 'hall', 'night', '2025-07-01', 10, 'APPROVED', 'Summer', now()),
      ('winter', 'gone', 'hall', 'day', '2025-01-10', 10, 'APPROVED', 'Winter', now()), ('orphan', 'gone', 'club', 'day', '${day}', 10, 'APPROVED', 'Orphan', now())`,
    `INSERT INTO "EventComment" (id, "eventId", "userId", "parentId", content) VALUES ('c1', 'upcoming', 'buyer', NULL, 'First'), ('c2', 'upcoming', 'artist', 'c1', 'Reply'), ('c3', 'upcoming', 'holder', 'c2', 'Reply to it')`,
    `INSERT INTO "Reservation" (id, "eventId", "userId", quantity, status, "expiresAt", "updatedAt") VALUES ('paid', 'upcoming', 'buyer', 2, 'CONVERTED', now(), now()),
      ('held', 'upcoming', 'holder', 1, 'ACTIVE', now() + interval '10 minutes', now()), ('over', 'upcoming', 'holder', 1, 'EXPIRED', now(), now())`,
    `INSERT INTO "Ticket" (id, "eventId", "reservationId", "userId", status, "purchasedAt", "updatedAt") VALUES ('t1', 'upcoming', 'paid', 'buyer', 'SOLD', now(), now()),
      ('t2', 'upcoming', 'paid', 'buyer', 'REFUNDED', now(), now()), ('t3', 'upcoming', 'held', NULL, 'RESERVED', NULL, now()), ('t4', 'upcoming', 'over', NULL, 'EXPIRED', NULL, now())`,
    `INSERT INTO "AuditLog" (id, "userId", action, "entityType", "entityId") VALUES ('a1', 'buyer', 'PURCHASE', 'Reservation', 'paid')`,
    // Two events whose hours overlap at one venue, which the old rule did not notice.
    `INSERT INTO "Event" (id, "artistId", "locationId", "timeSlotId", date, capacity, status, "updatedAt") VALUES ('clash', 'artist', 'hall', 'late', '${day}', 10, 'APPROVED', now())`,
  ]) await db.$executeRawUnsafe(sql);
  const columns = await columnsNow(); const filled = await contents(columns);

  // Data that breaks a rule stops the upgrade before it changes anything.
  const refused = migrate(); assert.notEqual(refused.status, 0); assert.match(refused.stdout + refused.stderr, /Event_venue_free/);
  assert.deepEqual(await columnsNow(), columns); assert.deepEqual(await contents(columns), filled);

  // The documented way out: a person resolves the clash, and the upgrade runs again.
  await db.$executeRawUnsafe(`DELETE FROM "Event" WHERE id = 'clash'`); const before = await contents(columns);
  assert.equal(prismaCli('migrate', 'resolve', '--rolled-back', '20261225180000_event_lifecycle').status, 0);
  const done = migrate(); assert.equal(done.status, 0, done.stdout + done.stderr); assert.match(done.stdout, /has data access only/);
  assert.deepEqual(await contents(columns), before, 'every old value is still there');
  const again = migrate(); assert.equal(again.status, 0); assert.match(again.stdout, /No pending migrations/);

  const event = async (key: string) => db.event.findUniqueOrThrow({ where: { id: key } });
  assert.deepEqual([(await event('summer')).startsAt.toISOString(), (await event('summer')).endsAt.toISOString()], ['2025-07-01T21:00:00.000Z', '2025-07-02T01:00:00.000Z'], 'summer time, past midnight');
  assert.equal((await event('winter')).startsAt.toISOString(), '2025-01-10T13:00:00.000Z');
  assert.ok((await event('orphan')).accountRestrictedAt); assert.equal((await event('winter')).accountRestrictedAt, null, 'it took place before the deactivation');
  const [{ count: invalid }] = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND NOT convalidated`; assert.equal(invalid, 0n);

  // The real server, with nothing but the application role.
  const port = 20_000 + Math.floor(Math.random() * 20_000); const base = `http://127.0.0.1:${port}/api`; let log = '';
  const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], { env: { ...process.env, DATABASE_URL: url(app), MIGRATION_DATABASE_URL: '', PORT: String(port) } });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { log += chunk; });
  try {
    const call = async (method: string, address: string, body?: object) => {
      const r = await fetch(base + address, { method, headers: { origin: ORIGIN, cookie: `eventora_session=${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
      return { status: r.status, body: await r.json() as any };
    };
    for (let i = 0; ; i++) { try { await call('GET', '/health/db'); break; } catch (error) { if (i > 100 || server.exitCode !== null) throw new Error(`The server did not start: ${log}`, { cause: error }); await new Promise(r => setTimeout(r, 100)); } }
    assert.deepEqual((await call('GET', `/events?fromDate=${dateIn(0)}`)).body.items.map((e: any) => [e.id, e.available]), [['upcoming', 8]]);
    assert.deepEqual((await call('GET', '/tickets/my')).body.items.map((t: any) => t.status).sort(), ['REFUNDED', 'SOLD'], 'an old session and its tickets still work');
    assert.deepEqual((await call('GET', '/events/upcoming/comments')).body.items.map((c: any) => c.id).sort(), ['c1', 'c2', 'c3']);
    const hold = await call('POST', '/reservations', { eventId: 'upcoming', quantity: 1 }); assert.equal(hold.status, 201, JSON.stringify(hold.body));
    assert.equal((await call('POST', `/tickets/purchase/${hold.body.id}`)).status, 200); assert.equal((await call('DELETE', '/events/upcoming/comments/c1')).status, 200);
    assert.equal(await db.eventComment.count(), 3);
  } finally { const ended = new Promise(r => server.once('exit', r)); server.kill('SIGTERM'); await ended; }
});
