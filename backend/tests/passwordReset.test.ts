import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import bcrypt from 'bcryptjs';
import type { Prisma } from '@prisma/client';
import { createApp } from '../src/app.js';
import { emailSender } from '../src/email/index.js';
import type { MemorySender } from '../src/email/localSenders.js';
import { cleanupAuth } from '../src/jobs/cleanupAuth.js';
import { breachService } from '../src/lib/breachCheck.js';
import { hashPassword } from '../src/lib/password.js';
import { prisma } from '../src/lib/prisma.js';
import { ORIGIN, sessionCookie, verifyDatabase } from './helpers.js';

const outbox = emailSender as MemorySender;
const password = 'Quartz-lemur-42-violin'; const next = 'Marble-otter-17-cello';
let hash: string; let server: Server; let base: string;
let hook: ((p: Prisma.MiddlewareParams) => unknown) | undefined;
prisma.$use(async (params, run) => { await hook?.(params); return run(params); });

const mine = { email: { startsWith: 'reset_', endsWith: '@example.invalid' } };
async function clean() {
  await verifyDatabase(); hook = undefined; outbox.failWith = undefined; outbox.sent.length = 0; breachService.url = null;
  await prisma.auditLog.deleteMany({ where: { user: mine } }); await prisma.user.deleteMany({ where: mine }); await prisma.authThrottle.deleteMany();
}
before(async () => {
  await verifyDatabase(); hash = await hashPassword(password);
  server = createApp({ uploadsDir: '/private/tmp/eventora-test-no-uploads' }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string'); base = `http://127.0.0.1:${address.port}/api/auth`;
});
beforeEach(clean);
after(async () => { server?.close(); await clean(); await prisma.$disconnect(); });

const newUser = (data = {}) => prisma.user.create({ data: { email: `reset_${randomUUID()}@example.invalid`, name: 'Reset', role: 'USER', password: hash, emailVerifiedAt: new Date(), ...data } });
async function send(path: string, body?: unknown, cookie = '') {
  const r = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { origin: ORIGIN, cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, text: await r.text(), cookie: r.headers.getSetCookie().find(c => c.startsWith('eventora_session='))?.split(';')[0] ?? '' };
}
const me = async (cookie: string) => (await send('/me', undefined, cookie)).status;
const login = (email: string, pass: string) => send('/login', { email, password: pass });
const until = async (check: () => unknown) => { for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 10)); } assert.fail('timed out'); };
/** Asks for a link and returns the token from the email. */
async function link(email: string) {
  const count = outbox.sent.length; assert.equal((await send('/password/forgot', { email })).status, 202);
  await until(() => outbox.sent.length > count); const mail = outbox.sent.at(-1)!; assert.equal(mail.template, 'passwordReset'); assert.equal(mail.to, email);
  const url = new URL((mail.data as { url: string }).url); assert.equal(url.origin + url.pathname + url.search, `${ORIGIN}/reset-password`);
  return new URLSearchParams(url.hash.slice(1)).get('token')!;
}
const reset = (token: string, pass = next) => send('/password/reset', { token, password: pass });
const actions = async (userId: string) => (await prisma.auditLog.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } })).map(a => a.action);

test('an emailed link sets a new password once, signs out everywhere and tells the owner', async () => {
  const user = await newUser(); const sessions = [await sessionCookie(user.id), await sessionCookie(user.id)];
  const older = await link(user.email); const token = await link(user.email);
  assert.ok(!JSON.stringify(await prisma.passwordResetToken.findMany()).includes(token)); assert.ok(Buffer.from(token, 'base64url').length === 32);
  const done = await reset(token); assert.equal(done.status, 200, done.text); assert.equal(done.cookie, '', 'the user signs in normally afterwards');
  for (const cookie of sessions) assert.equal(await me(cookie), 401);
  assert.equal((await login(user.email, password)).status, 401); assert.equal((await login(user.email, next)).status, 200);
  for (const used of [token, older]) assert.match((await reset(used, 'Another-heron-99-flute')).text, /expired or was already used/);
  await until(() => outbox.sent.at(-1)!.template === 'passwordChanged'); assert.ok(!outbox.sent.at(-1)!.text.includes(next));
  assert.deepEqual((await actions(user.id)).slice(0, 3), ['PASSWORD_RESET_REQUESTED', 'PASSWORD_RESET_REQUESTED', 'PASSWORD_RESET']);
});

test('one link used many times at once works once', async () => {
  const user = await newUser(); const token = await link(user.email);
  const passwords = Array.from({ length: 6 }, (_, i) => `Marble-otter-${i}-cello`); const replies = await Promise.all(passwords.map(p => reset(token, p)));
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 400, 400, 400, 400, 400]);
  assert.equal((await login(user.email, passwords[replies.findIndex(r => r.status === 200)])).status, 200);
});

test('links expire after thirty minutes and are cleaned up', async () => {
  const user = await newUser(); const token = await link(user.email); const { expiresAt } = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: user.id } });
  assert.ok(Math.abs(expiresAt.getTime() - Date.now() - 30 * 60_000) < 5000);
  await prisma.passwordResetToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } }); assert.equal((await reset(token)).status, 400);
  await cleanupAuth(); assert.equal(await prisma.passwordResetToken.count({ where: { userId: user.id } }), 0);
});

test('every address gets the same reply, and unknown, deactivated and administrator accounts get no link', async () => {
  const [user, gone, admin] = [await newUser(), await newUser({ deletedAt: new Date() }), await newUser({ role: 'ADMIN' })];
  const replies = []; for (const email of [`reset_${randomUUID()}@example.invalid`, gone.email, admin.email, user.email]) replies.push(await send('/password/forgot', { email }));
  assert.equal(new Set(replies.map(r => JSON.stringify(r))).size, 1); await until(() => outbox.sent.length);
  await new Promise(r => setTimeout(r, 100)); assert.deepEqual(outbox.sent.map(m => m.to), [user.email]);
  // A link made before a promotion or deactivation is refused as well.
  const token = await link(user.email); await prisma.user.update({ where: { id: user.id }, data: { role: 'ADMIN' } }); assert.equal((await reset(token)).status, 400);
});

test('requests for links are limited, and a failing email changes nothing visible', async () => {
  const user = await newUser(); outbox.failWith = 'unavailable'; const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await send('/password/forgot', { email: user.email })).status); assert.deepEqual(statuses, [202, 202, 202, 429, 429]);
  for (let i = 0; i < 8; i++) statuses.push((await send('/password/forgot', { email: `reset_${i}@example.invalid` })).status); assert.equal(statuses.at(-1), 429);
});

test('a reset is all or nothing, and lets the user in after too many failed logins', async () => {
  const user = await newUser(); const token = await link(user.email); const cookie = await sessionCookie(user.id);
  for (let i = 0; i < 6; i++) await login(user.email, 'wrong'); assert.equal((await login(user.email, password)).status, 429);
  hook = p => { if (p.model === 'AuditLog' && (p.args.data as { action: string }).action === 'PASSWORD_RESET') throw new Error('CONTROLLED_TEST_FAILURE'); };
  assert.equal((await reset(token)).status, 500); assert.equal(await me(cookie), 200);
  hook = undefined; assert.equal((await reset(token)).status, 200); assert.equal((await login(user.email, next)).status, 200);
});

test('changing a password keeps this browser signed in and ends all other sessions and links', async () => {
  const user = await newUser(); const [here, elsewhere] = [await sessionCookie(user.id), await sessionCookie(user.id)]; const token = await link(user.email);
  const change = (currentPassword: string, newPassword: string, cookie = here) => send('/password/change', { currentPassword, newPassword }, cookie);
  assert.equal((await change(password, next, '')).status, 401);
  assert.match((await change('wrong', next)).text, /current password is wrong/); assert.match((await change(password, 'short')).text, /at least 8/); assert.match((await change(password, password)).text, /must be different/);
  assert.equal(await me(here), 200, 'refusals change nothing');
  const done = await change(password, next); assert.equal(done.status, 200, done.text); assert.notEqual(done.cookie, here);
  assert.equal(await me(done.cookie), 200); assert.equal(await me(here), 401); assert.equal(await me(elsewhere), 401); assert.equal((await reset(token)).status, 400);
  assert.equal((await login(user.email, next)).status, 200); assert.ok((await actions(user.id)).includes('PASSWORD_CHANGED'));
});

test('a stolen session cannot guess the current password, and two changes at once give one winner', async () => {
  const user = await newUser(); const cookie = await sessionCookie(user.id);
  const both = await Promise.all(['Marble-otter-1-cello', 'Marble-otter-2-cello'].map(newPassword => send('/password/change', { currentPassword: password, newPassword }, cookie)));
  assert.equal(both.filter(r => r.status === 200).length, 1); assert.ok(both.every(r => [200, 400, 401, 409].includes(r.status)));
  const current = both.find(r => r.status === 200)!.cookie; await prisma.authThrottle.deleteMany();
  const guesses = await Promise.all(Array.from({ length: 12 }, (_, i) => send('/password/change', { currentPassword: `guess ${i}`, newPassword: next }, current)));
  assert.equal(guesses.filter(r => r.status === 400).length, 5); assert.equal(guesses.filter(r => r.status === 429).length, 7);
});

test('an administrator can change a password, and the notice offers no reset link', async () => {
  const admin = await newUser({ role: 'ADMIN' }); const cookie = await sessionCookie(admin.id);
  assert.equal((await send('/password/change', { currentPassword: password, newPassword: next }, cookie)).status, 200);
  await until(() => outbox.sent.length); assert.ok(!outbox.sent[0].text.includes('forgot-password'));
});

test('a bcrypt hash is replaced at the next login, and a wrong password does not replace it', async () => {
  const user = await newUser({ password: await bcrypt.hash(password, 10) }); const stored = async () => (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).password;
  await login(user.email, 'wrong'); assert.match(await stored(), /^\$2/);
  assert.equal((await login(user.email, password)).status, 200); const upgraded = await stored(); assert.match(upgraded, /^\$scrypt\$/);
  assert.equal((await login(user.email, password)).status, 200); assert.equal(await stored(), upgraded);
});

test('leaked passwords are refused, only a hash prefix is sent, and an outage does not block anyone', async () => {
  const leaked = 'Copper-heron-88-banjo'; const digest = createHash('sha1').update(leaked).digest('hex').toUpperCase();
  let mode: 'found' | 'padding' | 'down' = 'found'; const asked: string[] = [];
  const service = createServer((req, res) => { asked.push(req.url!); res.writeHead(mode === 'down' ? 503 : 200).end(`${'0'.repeat(35)}:7\r\n${digest.slice(5)}:${mode === 'found' ? 42 : 0}`); }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => service.once('listening', resolve)); const address = service.address(); assert.ok(address && typeof address !== 'string');
  try {
    breachService.url = `http://127.0.0.1:${address.port}/range/`; const user = await newUser(); const token = await link(user.email);
    assert.match((await reset(token, leaked)).text, /data leak/); assert.deepEqual(asked, [`/range/${digest.slice(0, 5)}`]);
    const signup = await send('/register', { email: `reset_${randomUUID()}@example.invalid`, password: leaked, name: 'x', role: 'USER', isAdult: true, acceptsTerms: true }); assert.match(signup.text, /data leak/);
    mode = 'padding'; assert.equal((await reset(token, leaked)).status, 200);
    mode = 'down'; assert.equal((await reset(await link(user.email), leaked)).status, 200);
  } finally { service.close(); breachService.url = null; }
});
