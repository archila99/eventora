/** Runs the real server as its own process, with a connection to the database that the tests can cut or freeze. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { PrismaClient } from '@prisma/client';
import { applyRuntimePrivileges, runtimeAccessProblem } from '../src/db/runtimeRole.js';
import { databaseBusy, databaseUnavailable } from '../src/lib/bookingTransaction.js';
import { prisma } from '../src/lib/prisma.js';
import { make, useApi } from './harness.js';
import { deferred, ORIGIN, sessionCookie } from './helpers.js';

useApi();
const SECRET = 'Zebra7Marker';

/** Passes connections on to PostgreSQL until told otherwise. */
async function cable() {
  const target = new URL(process.env.DATABASE_URL!); const sockets = new Set<Socket>(); let state: 'up' | 'cut' | 'frozen' = 'up';
  const server: Server = createServer(client => {
    if (state === 'cut') return void client.destroy();
    const database = connect(Number(target.port || 5432), target.hostname); for (const s of [client, database]) { sockets.add(s); s.on('error', () => undefined); s.on('close', () => { sockets.delete(s); client.destroy(); database.destroy(); }); }
    client.on('data', data => { if (state !== 'frozen') database.write(data); }); database.on('data', data => { if (state !== 'frozen') client.write(data); });
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = new URL(target); url.hostname = '127.0.0.1'; url.port = String((server.address() as { port: number }).port);
  return { url, set(next: typeof state) { state = next; if (next !== 'frozen') for (const s of sockets) s.destroy(); }, end() { for (const s of sockets) s.destroy(); server.close(); } };
}

/** The server as `npm start` runs it. `log` holds everything it wrote. */
async function start(databaseUrl: string) {
  const port = 20_000 + Math.floor(Math.random() * 20_000); const base = `http://127.0.0.1:${port}`; const output = { log: '' };
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], { env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: databaseUrl, PORT: String(port) } });
  for (const stream of [server.stdout!, server.stderr!]) stream.on('data', chunk => { output.log += chunk; });
  const ended = new Promise<number | null>(resolve => server.once('exit', resolve));
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(base + path, { ...init, headers: { origin: ORIGIN, 'Content-Type': 'application/json', ...init.headers } });
    return { status: r.status, headers: r.headers, text: await r.text() };
  };
  for (let i = 0; ; i++) { try { await call('/health'); break; } catch { assert.ok(i < 150 && server.exitCode === null, output.log); await new Promise(r => setTimeout(r, 100)); } }
  return { call, output, ended, stop: () => server.kill('SIGTERM'), server };
}
const eventually = async (check: () => Promise<boolean>, what: string) => { for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(what); };

test('a lost or frozen database gives a prompt 503 without details, and the server recovers by itself', { timeout: 60_000 }, async () => {
  const line = await cable(); line.url.searchParams.set('socket_timeout', '2'); line.url.searchParams.set('connect_timeout', '2'); const app = await start(line.url.href);
  try {
    assert.equal((await app.call('/api/events')).status, 200); assert.equal((await app.call('/api/health/db')).status, 200);
    for (const state of ['cut', 'frozen'] as const) {
      line.set(state);
      const started = Date.now(); const [list, login, ready, alive] = await Promise.all([app.call('/api/events?search=' + SECRET), app.call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: `${SECRET}@example.invalid`, password: SECRET }), headers: { cookie: `eventora_session=${SECRET}` } }), app.call('/api/health/db'), app.call('/api/health')]);
      assert.ok(Date.now() - started < 9000, `${state}: ${Date.now() - started} ms`);
      for (const reply of [list, login]) {
        assert.equal(reply.status, 503, `${state}: ${reply.text}`); assert.ok(Number(reply.headers.get('retry-after')) > 0); assert.match(JSON.parse(reply.text).error, /try again/); assert.doesNotMatch(reply.text, /127\.0\.0\.1|postgres|prisma|eventora_test/i);
      }
      assert.equal(ready.status, 503); assert.deepEqual(JSON.parse(ready.text), { ok: false, db: 'error' }); assert.equal(alive.status, 200, 'a healthy process is not restarted for this');
      line.set('up'); await eventually(async () => (await app.call('/api/health/db')).status === 200 && (await app.call('/api/events')).status === 200, `recovers after ${state}`);
    }
    assert.match(app.output.log, /\[request\] requestId=[0-9a-f-]{36} method=POST route=\/api\/auth\/login status=503 ms=\d+/); assert.match(app.output.log, /\[not_ready\]/);
    assert.ok(!app.output.log.includes(SECRET), 'no search, password, address or cookie in the log');
  } finally { line.end(); app.stop(); assert.equal(await app.ended, 0); }
});

test('stopping lets a booking under way finish, takes no new requests, and leaves nothing half done', { timeout: 60_000 }, async () => {
  const f = await make(5, 2); const app = await start(process.env.DATABASE_URL!); const cookies = await Promise.all(f.attendees.map(a => sessionCookie(a.id)));
  const reserve = (i: number) => app.call('/api/reservations', { method: 'POST', headers: { cookie: cookies[i] }, body: JSON.stringify({ eventId: f.event.id, quantity: 1 }) });
  const held = deferred(); const release = deferred();
  const holder = prisma.$transaction(async tx => { await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${f.event.id} FOR UPDATE`; held.resolve(); await release.promise; }, { timeout: 10_000 });
  await held.promise; const booking = reserve(0);
  await eventually(async () => (await prisma.$queryRaw<unknown[]>`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`).length > 0, 'the booking waits');
  app.stop(); await new Promise(r => setTimeout(r, 300)); await assert.rejects(reserve(1), 'no new connections'); app.stop(); // a second signal changes nothing
  assert.equal(app.server.exitCode, null, 'still waiting for the booking'); release.resolve(); await holder;
  const { status, text } = await booking; assert.equal(status, 201, text); assert.equal(await app.ended, 0, app.output.log);
  assert.deepEqual((await prisma.reservation.findMany({ where: { eventId: f.event.id } })).map(r => [r.id, r.status]), [[JSON.parse(text).id, 'ACTIVE']]);
  assert.equal(await prisma.auditLog.count({ where: { action: 'RESERVATION_CREATED', userId: { in: f.attendees.map(a => a.id) } } }), 1);
  assert.equal((await prisma.$queryRaw<unknown[]>`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in transaction%'`).length, 0);
});

test('every connection has time limits, and running into one counts as a busy database', async () => {
  const [limits] = await prisma.$queryRaw<unknown[]>`SELECT current_setting('statement_timeout') AS statement, current_setting('lock_timeout') AS lock, current_setting('idle_in_transaction_session_timeout') AS idle`;
  assert.deepEqual(limits, { statement: '10s', lock: '5s', idle: '15s' });
  await assert.rejects(prisma.$transaction(async tx => { await tx.$executeRaw`SET LOCAL statement_timeout = 50`; await tx.$queryRaw`SELECT pg_sleep(2)::text`; }), e => databaseBusy(e) && !databaseUnavailable(e));
  await assert.rejects(prisma.$queryRaw`SELECT pg_terminate_backend(pg_backend_pid())`, e => databaseUnavailable(e)); await eventually(() => prisma.event.count({ where: { id: 'x' } }).then(n => n === 0, () => false), 'works again');
  await assert.rejects(prisma.$queryRaw`SELECT 1/0`, e => !databaseBusy(e) && !databaseUnavailable(e), 'a mistake of ours stays a 500');
});

test('the server is not ready while its role lacks access to a table it needs', async () => {
  const role = `ready_${Date.now()}`; const url = new URL(process.env.DATABASE_URL!); url.username = role; url.password = 'x'; await prisma.$executeRawUnsafe(`CREATE ROLE "${role}" LOGIN PASSWORD 'x'`);
  const db = new PrismaClient({ datasources: { db: { url: url.href } } });
  try {
    assert.match((await runtimeAccessProblem(db))!, /No \w+ access to table/); await prisma.$transaction(tx => applyRuntimePrivileges(tx, role)); assert.equal(await runtimeAccessProblem(db), null);
    await prisma.$executeRawUnsafe(`REVOKE UPDATE ON "Ticket" FROM "${role}"`); assert.equal(await runtimeAccessProblem(db), 'No UPDATE access to table Ticket');
  } finally { await db.$disconnect(); await prisma.$executeRawUnsafe(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "${role}"`); await prisma.$executeRawUnsafe(`DROP ROLE "${role}"`); }
});
