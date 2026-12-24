import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { config } from '../src/config/env.js';
import { hashPassword } from '../src/lib/password.js';
import { prisma } from '../src/lib/prisma.js';
import { cleanup, fixture, verifyDatabase } from './helpers.js';

const password = 'Quartz-lemur-42-violin';
let server: Server; let base: string;

before(async () => {
  await verifyDatabase();
  server = createApp({ uploadsDir: '/private/tmp/eventora-test-no-uploads' }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}/api`;
});
afterEach(async () => {
  await verifyDatabase();
  // Refresh tokens cascade with their user.
  await prisma.user.deleteMany({ where: { email: { startsWith: 'auth_', endsWith: '@example.invalid' } } });
});
after(async () => { server?.close(); await prisma.$disconnect(); });

const newUser = async () => prisma.user.create({ data: {
  email: `auth_${randomUUID()}@example.invalid`, name: 'Auth', role: 'USER', password: await hashPassword(password), emailVerifiedAt: new Date(),
} });
const cookieOf = (r: Response) => r.headers.getSetCookie().find(c => c.startsWith('refreshToken='))?.split(';')[0] ?? '';
const login = async (email: string) => {
  const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  assert.equal(r.status, 200);
  return { cookie: cookieOf(r), token: (await r.json() as { token: string }).token };
};
const refresh = (cookie: string) => fetch(base + '/auth/refresh', { method: 'POST', headers: { cookie } });
const live = (userId: string) => prisma.refreshToken.count({ where: { userId, revokedAt: null } });

test('concurrent refreshes with one token rotate it exactly once', async () => {
  for (let round = 0; round < 5; round++) {
    const user = await newUser(); const { cookie } = await login(user.email);
    const responses = await Promise.all(Array.from({ length: 10 }, () => refresh(cookie)));
    assert.deepEqual(responses.map(r => r.status).sort(), [200, ...Array(9).fill(401)]);
    assert.equal(await prisma.refreshToken.count({ where: { userId: user.id } }), 2, 'one original and one replacement');
    assert.equal(await live(user.id), 1);
    const winner = responses.find(r => r.status === 200)!;
    assert.equal((await refresh(cookieOf(winner))).status, 200, 'the replacement works');
    assert.equal((await refresh(cookie)).status, 401, 'the original stays spent');
  }
});

test('separate sessions of one user refresh independently', async () => {
  const user = await newUser();
  const sessions = await Promise.all(Array.from({ length: 5 }, () => login(user.email)));
  const responses = await Promise.all(sessions.map(s => refresh(s.cookie)));
  assert.ok(responses.every(r => r.status === 200));
  assert.equal(await live(user.id), 5);
});

test('expired, revoked, deactivated and unknown sessions cannot refresh', async () => {
  const user = await newUser();
  const expired = await login(user.email);
  await prisma.refreshToken.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await refresh(expired.cookie)).status, 401);
  const ended = await login(user.email);
  await fetch(base + '/auth/logout', { method: 'POST', headers: { cookie: ended.cookie } });
  assert.equal((await refresh(ended.cookie)).status, 401);
  const deactivated = await login(user.email);
  await prisma.user.update({ where: { id: user.id }, data: { deletedAt: new Date() } });
  assert.equal((await refresh(deactivated.cookie)).status, 401);
  assert.equal((await refresh(`refreshToken=${randomBytes(48).toString('base64url')}`)).status, 401);
  assert.equal((await refresh('')).status, 401);
});

test('refresh tokens are stored only as hashes', async () => {
  const user = await newUser(); const { cookie } = await login(user.email);
  const raw = cookie.slice('refreshToken='.length); assert.ok(raw.length >= 64);
  const [row] = await prisma.refreshToken.findMany({ where: { userId: user.id } });
  assert.match(row.tokenHash, /^[0-9a-f]{64}$/); assert.notEqual(row.tokenHash, raw);
});

test('access tokens use the configured lifetime and secret, and forgeries are rejected', async () => {
  const user = await newUser(); const { token } = await login(user.email);
  const payload = jwt.verify(token, config.accessTokenSecret) as jwt.JwtPayload;
  assert.equal(payload.exp! - payload.iat!, 15 * 60);
  const me = (value: string) => fetch(base + '/auth/me', { headers: { Authorization: `Bearer ${value}` } }).then(r => r.status);
  assert.equal(await me(token), 200);
  const claims = { userId: user.id, email: user.email, role: 'ADMIN' };
  for (const forged of [
    jwt.sign(claims, config.refreshTokenSecret), jwt.sign(claims, 'change-me-in-production'), jwt.sign(claims, '', { algorithm: 'none' }),
    jwt.sign(claims, config.accessTokenSecret, { expiresIn: -1 }),
  ]) assert.equal(await me(forged), 401);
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
