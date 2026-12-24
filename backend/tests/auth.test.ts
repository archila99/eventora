import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { Prisma } from '@prisma/client';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/lib/password.js';
import { prisma } from '../src/lib/prisma.js';
import { hashSessionToken, lockUser, SESSION_LIMITS } from '../src/services/sessionService.js';
import { cleanup, deferred, fixture, ORIGIN, sessionCookie, verifyDatabase } from './helpers.js';

const password = 'Quartz-lemur-42-violin';
let server: Server; let base: string;
/** Makes one kind of database call fail, as an outage or a bug would. */
let failOn: ((p: Prisma.MiddlewareParams) => boolean) | undefined;
prisma.$use((params, next) => { if (failOn?.(params)) throw new Error('CONTROLLED_TEST_FAILURE'); return next(params); });

before(async () => {
  await verifyDatabase();
  server = createApp({ uploadsDir: '/private/tmp/eventora-test-no-uploads' }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}/api`;
});
afterEach(async () => {
  failOn = undefined;
  await verifyDatabase();
  const mine = { email: { startsWith: 'auth_', endsWith: '@example.invalid' } };
  const ids = (await prisma.user.findMany({ where: mine, select: { id: true } })).map(u => u.id);
  await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: ids } }, { entityId: { in: ids } }] } });
  await prisma.pendingSignupSession.deleteMany({ where: mine });
  // Sessions cascade with their user.
  await prisma.user.deleteMany({ where: mine });
});
after(async () => { server?.close(); await prisma.$disconnect(); });

const newUser = async (role = 'USER') => prisma.user.create({ data: {
  email: `auth_${randomUUID()}@example.invalid`, name: 'Auth', role, password: await hashPassword(password), emailVerifiedAt: new Date(),
} });
const send = (method: string, path: string, cookie = '', body?: unknown) => fetch(base + path, {
  method, headers: { origin: ORIGIN, cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const setCookie = (r: Response) => r.headers.getSetCookie().find(c => c.startsWith('eventora_session=')) ?? '';
const tryLogin = (email: string, cookie = '') => send('POST', '/auth/login', cookie, { email, password });
const login = async (email: string, cookie = '') => {
  const r = await tryLogin(email, cookie); assert.equal(r.status, 200);
  return setCookie(r).split(';')[0];
};
const me = async (cookie: string) => (await send('GET', '/auth/me', cookie)).status;
const sessions = (userId: string) => prisma.session.count({ where: { userId } });

test('registration signs the new user in, and login works afterwards', async () => {
  const email = `auth_${randomUUID()}@example.invalid`;
  const started = await (await send('POST', '/auth/register', '', { email, password, name: 'New', role: 'ARTIST' })).json() as { sessionId: string; otpPreview: string };
  const verified = await send('POST', '/auth/verify-otp', '', { sessionId: started.sessionId, code: started.otpPreview });
  assert.equal(verified.status, 201); assert.ok(!('token' in (await verified.json() as object)));
  const profile = await (await send('GET', '/auth/me', setCookie(verified).split(';')[0])).json() as Record<string, unknown>;
  assert.equal(profile.email, email); assert.equal(profile.role, 'ARTIST'); assert.ok(profile.emailVerifiedAt);
  assert.deepEqual(Object.keys(profile).sort(), ['createdAt', 'email', 'emailVerifiedAt', 'id', 'name', 'role']);
  await login(email);
});

test('the session token exists only in an HttpOnly cookie and is stored only as a hash', async () => {
  const user = await newUser(); const response = await tryLogin(user.email);
  const cookie = setCookie(response); const token = cookie.split(';')[0].split('=')[1];
  assert.match(cookie, /; Path=\/; .*HttpOnly; SameSite=Lax$/); assert.ok(Buffer.from(token, 'base64url').length === 32);
  const body = await response.text(); assert.ok(!body.includes(token) && !/token|password/i.test(body));
  const [row] = await prisma.session.findMany({ where: { userId: user.id } });
  assert.equal(row.tokenHash, hashSessionToken(token)); assert.notEqual(row.tokenHash, token);
});

test('wrong passwords and made-up or old-style credentials are refused', async () => {
  const user = await newUser();
  assert.equal((await send('POST', '/auth/login', '', { email: user.email, password: password + 'x' })).status, 401);
  const [row] = await Promise.all([prisma.session.create({ data: { userId: user.id, tokenHash: hashSessionToken('real') } })]);
  for (const value of ['', randomBytes(32).toString('base64url'), row.tokenHash, row.id, user.id]) assert.equal(await me(`eventora_session=${value}`), 401);
  assert.equal((await fetch(base + '/auth/me', { headers: { Authorization: 'Bearer real' } })).status, 401);
});

test('sessions end after their idle time and at their maximum age, sooner for administrators', async () => {
  const minute = 60_000;
  for (const [role, { idle, max }] of [['USER', SESSION_LIMITS.standard], ['ARTIST', SESSION_LIMITS.standard], ['ADMIN', SESSION_LIMITS.admin]] as const) {
    const user = await newUser(role); const cookie = await login(user.email);
    const age = (created: number, used: number) => prisma.session.updateMany({ where: { userId: user.id },
      data: { createdAt: new Date(Date.now() - created), lastUsedAt: new Date(Date.now() - used) } });
    await age(idle - minute, idle - minute); assert.equal(await me(cookie), 200, `${role} just inside idle`);
    await age(idle + minute, idle + minute); assert.equal(await me(cookie), 401, `${role} idle`);
    await age(max - minute, 0); assert.equal(await me(cookie), 200, `${role} just inside maximum`);
    await age(max + minute, 0); assert.equal(await me(cookie), 401, `${role} maximum, although active`);
  }
});

test('parallel requests share one session, and use is recorded at most every five minutes', async () => {
  const user = await newUser(); const cookie = await login(user.email);
  const lastUsed = async () => (await prisma.session.findFirstOrThrow({ where: { userId: user.id } })).lastUsedAt.getTime();
  const fresh = await lastUsed(); await me(cookie); assert.equal(await lastUsed(), fresh);
  await prisma.session.updateMany({ where: { userId: user.id }, data: { lastUsedAt: new Date(Date.now() - 6 * 60_000) } });
  assert.deepEqual(await Promise.all(Array.from({ length: 20 }, () => me(cookie))), Array(20).fill(200));
  assert.ok(Date.now() - await lastUsed() < 60_000); assert.equal(await sessions(user.id), 1);
});

test('logout ends that session at once and leaves other browsers signed in', async () => {
  const user = await newUser(); const [here, elsewhere] = [await login(user.email), await login(user.email)];
  const response = await send('POST', '/auth/logout', here);
  assert.equal(response.status, 200); assert.match(setCookie(response), /^eventora_session=; .*Expires=Thu, 01 Jan 1970/);
  assert.equal(await me(here), 401); assert.equal(await me(elsewhere), 200);
  assert.equal((await send('POST', '/auth/logout', here)).status, 200, 'repeating it is harmless');
});

test('signing in replaces the session the browser had, and clears expired ones', async () => {
  const user = await newUser(); const first = await login(user.email);
  const second = await login(user.email, first);
  assert.notEqual(second, first); assert.equal(await me(first), 401); assert.equal(await me(second), 200);
  await prisma.session.updateMany({ where: { userId: user.id }, data: { lastUsedAt: new Date(0) } });
  await login(user.email); assert.equal(await sessions(user.id), 1);
});

test('deactivation and role changes apply to the very next request on every route', async () => {
  const f = await fixture(5, 1);
  try {
    const artist = await sessionCookie(f.artist.id); const admin = await sessionCookie(f.admin.id);
    const attendee = await sessionCookie(f.attendees[0].id);
    const event = { locationId: f.location.id, date: '2099-02-02', timeSlotId: f.slot.id, capacity: 1, imageUrl: '/images/city-1.jpg' };
    assert.equal((await send('GET', '/events/my/requests', artist)).status, 200);
    await prisma.user.update({ where: { id: f.artist.id }, data: { role: 'USER' } });
    assert.equal((await send('POST', '/events', artist, event)).status, 403); assert.equal((await send('GET', '/events/my/requests', artist)).status, 403);

    assert.equal((await send('PATCH', `/admin/users/${f.artist.id}/deactivate`, admin)).status, 200);
    assert.equal(await sessions(f.artist.id), 0);
    // Even a session that somehow survived is useless once the account is deactivated.
    await prisma.user.update({ where: { id: f.attendees[0].id }, data: { deletedAt: new Date() } });
    for (const cookie of [artist, attendee]) for (const [method, path, body] of [
      ['GET', '/auth/me'], ['POST', '/events', event], ['POST', `/events/${f.event.id}/comments`, { content: 'x' }], ['GET', '/reservations/my'],
      ['POST', '/reservations', { eventId: f.event.id, quantity: 1 }], ['GET', '/tickets/my'], ['POST', '/tickets/purchase/x', {}],
    ] as const) assert.equal((await send(method, path, cookie, body)).status, 401, path);

    await prisma.user.update({ where: { id: f.admin.id }, data: { role: 'USER' } });
    for (const path of ['/users', '/admin/events', '/admin/audit', '/locations/all', '/time-slots/all']) assert.equal((await send('GET', path, admin)).status, 403, path);
  } finally { await cleanup(f); }
});

test('deactivation is all or nothing, and administrators cannot be deactivated', async () => {
  const [admin, user] = [await newUser('ADMIN'), await newUser()]; const [adminCookie, cookie] = [await login(admin.email), await login(user.email)];
  failOn = p => p.model === 'AuditLog';
  assert.equal((await send('PATCH', `/admin/users/${user.id}/deactivate`, adminCookie)).status, 500);
  failOn = undefined;
  assert.equal(await me(cookie), 200, 'nothing changed');
  assert.equal((await send('PATCH', `/admin/users/${admin.id}/deactivate`, adminCookie)).status, 400);
  assert.equal((await send('PATCH', '/admin/users/missing/deactivate', adminCookie)).status, 404);
  assert.equal((await send('PATCH', `/admin/users/${user.id}/deactivate`, adminCookie)).status, 200);
  assert.equal(await me(cookie), 401);
  assert.equal(await prisma.auditLog.count({ where: { action: 'USER_DEACTIVATED', entityId: user.id, userId: admin.id } }), 1);
});

test('a login that overlaps a password change or deactivation gets no session', async () => {
  for (const change of [{ password: await hashPassword('Another-lemur-43-cello') }, { deletedAt: new Date() }]) {
    const user = await newUser(); const locked = deferred(); const release = deferred();
    const changing = prisma.$transaction(async tx => {
      await lockUser(tx, user.id); await tx.user.update({ where: { id: user.id }, data: change });
      locked.resolve(); await release.promise;
    });
    await locked.promise;
    // The login still sees the old row, so its password check passes; then it waits for the lock.
    const attempt = tryLogin(user.email);
    for (let waiting = 0n; waiting === 0n;) {
      [{ waiting }] = await prisma.$queryRaw<Array<{ waiting: bigint }>>`SELECT count(*) AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FOR NO KEY UPDATE%'`;
    }
    release.resolve(); await changing;
    const response = await attempt; assert.equal(response.status, 401); assert.equal(setCookie(response), '');
    assert.equal(await sessions(user.id), 0);
  }
});

test('a database failure does not sign anyone out', async () => {
  const user = await newUser(); const cookie = await login(user.email);
  failOn = p => p.model === 'Session';
  for (const [method, path] of [['GET', '/auth/me'], ['POST', '/auth/logout']]) {
    const response = await send(method, path, cookie);
    assert.equal(response.status, 500, path); assert.equal(setCookie(response), '', 'the cookie is kept');
  }
  failOn = undefined; assert.equal(await me(cookie), 200);
});

test('a request from another website changes nothing, even with a valid cookie', async () => {
  const user = await newUser(); const cookie = await login(user.email);
  for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }, {}] as Record<string, string>[]) {
    assert.equal((await fetch(base + '/auth/logout', { method: 'POST', headers: { ...headers, cookie } })).status, 403);
  }
  const form = await fetch(base + '/auth/logout', { method: 'POST', headers: { origin: ORIGIN, cookie, 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(form.status, 415); assert.equal(await me(cookie), 200);
});

test('public event responses contain no email address', async () => {
  const f = await fixture(5);
  try {
    await prisma.eventComment.create({ data: { eventId: f.event.id, userId: f.attendees[0].id, content: 'Looking forward to it' } });
    for (const path of ['/events', `/events/${f.event.id}`, `/events/${f.event.id}/comments`]) {
      const body = await (await fetch(base + path)).text();
      assert.ok(body.includes(f.event.id), path); assert.ok(!body.includes('@example.invalid') && !body.includes('"email"'), path);
    }
  } finally { await cleanup(f); }
});
