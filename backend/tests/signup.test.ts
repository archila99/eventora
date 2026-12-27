import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { Prisma } from '@prisma/client';
import { createApp } from '../src/app.js';
import { config } from '../src/config/env.js';
import { emailSender } from '../src/email/index.js';
import type { MemorySender } from '../src/email/localSenders.js';
import { cleanupAuth } from '../src/jobs/cleanupAuth.js';
import { prisma } from '../src/lib/prisma.js';
import { countUse, LIMITS } from '../src/services/throttleService.js';
import { ORIGIN, sessionCookie, verifyDatabase } from './helpers.js';

const outbox = emailSender as MemorySender;
const password = 'Quartz-lemur-42-violin';
let server: Server; let base: string;
/** Runs before one kind of database call, to fail it or to change data at that moment. */
let hook: ((p: Prisma.MiddlewareParams) => unknown) | undefined;
prisma.$use(async (params, next) => { await hook?.(params); return next(params); });

const mine = { email: { startsWith: 'signup_', endsWith: '@example.invalid' } };
async function clean() {
  await verifyDatabase(); hook = undefined; outbox.failWith = undefined; outbox.sent.length = 0;
  await prisma.signupChallenge.deleteMany({ where: mine }); await prisma.auditLog.deleteMany({ where: { user: mine } }); await prisma.user.deleteMany({ where: mine });
  await prisma.authThrottle.deleteMany();
}
before(async () => {
  await verifyDatabase();
  server = createApp({ uploadsDir: '/private/tmp/eventora-test-no-uploads' }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}/api/auth`;
});
beforeEach(clean);
after(async () => { server?.close(); await clean(); await prisma.$disconnect(); });

const newEmail = () => `signup_${randomUUID()}@example.invalid`;
async function send(path: string, cookie = '', body?: unknown, method = 'POST', headers = {}) {
  const r = await fetch(base + path, { method, headers: { origin: ORIGIN, cookie, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = r.headers.getSetCookie();
  return { status: r.status, text: await r.text(), retryAfter: r.headers.get('retry-after'), set, cookie: (name: string) => set.find(c => c.startsWith(`eventora_${name}=`))?.split(';')[0] ?? '' };
}
const register = (email: string, extra = {}, cookie = '', headers = {}) => send('/register', cookie, { email, password, name: 'New', role: 'USER', isAdult: true, acceptsTerms: true, ...extra }, 'POST', headers);
const lastCode = () => { const mail = outbox.sent.at(-1)!; assert.equal(mail.template, 'verificationCode'); return (mail.data as { code: string }).code; };
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
/** Registers and returns the browser cookie and the emailed code. */
async function start(email = newEmail(), extra = {}) {
  const r = await register(email, extra); assert.equal(r.status, 201, r.text);
  return { email, cookie: r.cookie('signup'), code: lastCode() };
}
const verify = (cookie: string, code: string) => send('/register/verify', cookie, { code });
const login = (email: string, pass = password) => send('/login', '', { email, password: pass });
const users = (email: string) => prisma.user.findMany({ where: { email } });
const skipCooldown = (email: string) => prisma.signupChallenge.updateMany({ where: { email }, data: { codeSentAt: new Date(Date.now() - 61_000) } });

test('the emailed code creates the account, signs in and leaves no sign-up behind', async () => {
  const email = newEmail(); const started = await register(email.toUpperCase().replace('EXAMPLE.INVALID', 'example.invalid'), { role: 'ARTIST', name: ' New ' });
  assert.equal(started.status, 201); const code = lastCode();
  assert.match(started.set.join(), /^eventora_signup=[\w-]{43}; Max-Age=3600; Path=\/; .*HttpOnly; SameSite=Lax$/);
  assert.ok(!started.text.includes(code)); assert.deepEqual(Object.keys(JSON.parse(started.text).pending).sort(), ['canResend', 'email', 'expiresInSeconds', 'resendInSeconds']);
  const cookie = started.cookie('signup');
  assert.equal(JSON.parse((await send('/register', cookie, undefined, 'GET')).text).pending.email, email, 'reloading the page finds it');
  const row = await prisma.signupChallenge.findFirstOrThrow({ where: { email } });
  assert.ok(!JSON.stringify(row).includes(code) && !JSON.stringify(row).includes(cookie.split('=')[1]) && !JSON.stringify(row).includes(password));

  const done = await verify(cookie, ` ${code.slice(0, 3)} ${code.slice(3)} `); assert.equal(done.status, 201, done.text);
  const me = JSON.parse((await send('/me', done.cookie('session'), undefined, 'GET')).text);
  assert.equal(me.email, email); assert.equal(me.name, 'New'); assert.equal(me.role, 'ARTIST'); assert.ok(me.emailVerifiedAt);
  assert.equal(await prisma.auditLog.count({ where: { action: 'ACCOUNT_CREATED', userId: me.id } }), 1);
  assert.equal(await prisma.signupChallenge.count({ where: { email } }), 0); assert.equal((await verify(cookie, code)).status, 410);
  assert.equal((await login(email)).status, 200);
});

test('nobody can sign up without confirming their age and accepting the terms', async () => {
  for (const missing of [{ isAdult: undefined }, { acceptsTerms: undefined }, { isAdult: undefined, acceptsTerms: undefined }, { isAdult: false }, { acceptsTerms: false }, { isAdult: 'true' }, { acceptsTerms: 1 }, { isAdult: null }]) {
    const email = newEmail(); const r = await register(email, missing); const body = JSON.parse(r.text);
    assert.equal(r.status, 400, JSON.stringify(missing)); assert.equal(body.code, 'CONFIRMATION_REQUIRED'); assert.match(body.error, /18 or over.*terms of use/);
    assert.equal(r.cookie('signup'), ''); assert.equal(await prisma.signupChallenge.count({ where: { email } }), 0); assert.equal(outbox.sent.length, 0);
  }
  assert.equal(await prisma.authThrottle.count(), 0, 'a forgotten tick uses up no attempt');
  await start();
});

test('someone else registering the same address cannot take over a sign-up', async () => {
  const victim = await start(); const attacker = await start(victim.email, { password: 'Attacker-chosen-1', role: 'ARTIST', name: 'Mallory' });
  assert.notEqual(attacker.cookie, victim.cookie);
  // Codes work only in the browser they were made for, in both directions.
  assert.equal((await verify(victim.cookie, attacker.code)).status, 400); assert.equal((await verify(attacker.cookie, victim.code)).status, 400);
  assert.equal((await verify('', victim.code)).status, 410);
  assert.equal((await verify(victim.cookie, victim.code)).status, 201);
  const [user] = await users(victim.email); assert.equal(user.role, 'USER'); assert.equal(user.name, 'New');
  assert.equal((await login(victim.email)).status, 200); assert.equal((await login(victim.email, 'Attacker-chosen-1')).status, 401);
  assert.equal((await verify(attacker.cookie, attacker.code)).status, 409, 'the address now has an account');
  assert.equal((await users(victim.email)).length, 1);
});

test('twenty parallel guesses use up five attempts, and then even the right code fails', async () => {
  const s = await start();
  const replies = await Promise.all(Array.from({ length: 20 }, () => verify(s.cookie, wrong(s.code))));
  assert.ok(replies.every(r => r.status === 400)); assert.equal(replies.filter(r => /attempts? left|^{"error":"Too many wrong codes/.test(r.text)).length, 20);
  assert.equal((await prisma.signupChallenge.findFirstOrThrow({ where: { email: s.email } })).attempts, 5);
  assert.match((await verify(s.cookie, s.code)).text, /Too many wrong codes/);
  await skipCooldown(s.email); assert.equal((await send('/register/resend', s.cookie)).status, 200);
  const code = lastCode(); if (code !== s.code) assert.match((await verify(s.cookie, s.code)).text, /4 attempts left/, 'the old code is gone');
  assert.equal((await verify(s.cookie, code)).status, 201);
});

test('one code used many times at once creates one account and one session', async () => {
  const s = await start();
  const replies = await Promise.all(Array.from({ length: 5 }, () => verify(s.cookie, s.code)));
  assert.equal(replies.filter(r => r.status === 201).length, 1); const [user] = await users(s.email);
  assert.equal((await users(s.email)).length, 1); assert.equal(await prisma.session.count({ where: { userId: user.id } }), 1);
  assert.equal(replies.filter(r => r.cookie('session')).length, 1);
});

test('two browsers finishing for one address at once create one account', async () => {
  const email = newEmail(); const both = [await start(email), await start(email)];
  const replies = await Promise.all(both.map(s => verify(s.cookie, s.code)));
  assert.deepEqual(replies.map(r => r.status).sort(), [201, 409]); assert.equal((await users(email)).length, 1);
});

test('codes can be resent after a minute, twice, and parallel requests send one email', async () => {
  const s = await start(); const early = await send('/register/resend', s.cookie);
  assert.equal(early.status, 429); assert.ok(Number(early.retryAfter) > 50 && Number(early.retryAfter) <= 60); assert.equal(outbox.sent.length, 1);
  await skipCooldown(s.email);
  const replies = await Promise.all(Array.from({ length: 8 }, () => send('/register/resend', s.cookie)));
  assert.equal(replies.filter(r => r.status === 200).length, 1); assert.ok(replies.every(r => [200, 429].includes(r.status))); assert.equal(outbox.sent.length, 2);
  await skipCooldown(s.email); const last = await send('/register/resend', s.cookie); assert.equal(JSON.parse(last.text).pending.canResend, false);
  await skipCooldown(s.email); assert.match((await send('/register/resend', s.cookie)).text, /register again/); assert.equal(outbox.sent.length, 3);
  assert.equal(new Set(outbox.sent.map(m => m.idempotencyKey)).size, 3);
});

test('a code replaced while it is being checked is refused', async () => {
  const s = await start();
  hook = async p => { if (p.model === 'SignupChallenge' && p.action === 'deleteMany') { hook = undefined; await prisma.$executeRaw`UPDATE "SignupChallenge" SET "codeHash" = 'newer' WHERE email = ${s.email}`; } };
  const reply = await verify(s.cookie, s.code); assert.equal(reply.status, 400); assert.match(reply.text, /used or replaced/); assert.equal((await users(s.email)).length, 0);
});

test('if signing in fails, no account is left half made and the code still works', async () => {
  const s = await start(); hook = p => { if (p.model === 'Session' && p.action === 'create') throw new Error('CONTROLLED_TEST_FAILURE'); };
  assert.equal((await verify(s.cookie, s.code)).status, 500); assert.equal((await users(s.email)).length, 0);
  hook = undefined; assert.equal((await verify(s.cookie, s.code)).status, 201);
});

test('codes expire after ten minutes and sign-ups after an hour, whatever the database time zone', async () => {
  const s = await start(); const age = (minutes: number) => prisma.signupChallenge.updateMany({ where: { email: s.email }, data: {
    createdAt: new Date(Date.now() - minutes * 60_000), codeSentAt: new Date(Date.now() - minutes * 60_000), codeExpiresAt: new Date(Date.now() + (10 - minutes) * 60_000) } });
  await age(10.1); assert.match((await verify(s.cookie, s.code)).text, /expired. Please ask for a new one/);
  assert.equal((await send('/register/resend', s.cookie)).status, 200); await age(9.9); assert.match((await verify(s.cookie, wrong(lastCode()))).text, /4 attempts left/);
  await age(59); await cleanupAuth(); assert.equal(await prisma.signupChallenge.count({ where: { email: s.email } }), 1);
  await age(61); assert.equal((await send('/register/resend', s.cookie)).status, 410); assert.deepEqual(JSON.parse((await send('/register', s.cookie, undefined, 'GET')).text), { pending: null });
  await cleanupAuth(); assert.equal(await prisma.signupChallenge.count({ where: { email: s.email } }), 0);
});

test('cleanup removes expired sessions and counters but keeps live ones', async () => {
  const s = await start(); await verify(s.cookie, s.code); const [user] = await users(s.email); const old = await sessionCookie(user.id);
  await prisma.session.updateMany({ where: { userId: user.id }, data: { lastUsedAt: new Date(0) } }); await sessionCookie(user.id);
  await countUse(LIMITS.signupPerEmailHour, 'old', Date.now() - 2 * 3_600_000); const live = await prisma.authThrottle.count({ where: { expiresAt: { gt: new Date() } } });
  await cleanupAuth(); assert.equal(await prisma.session.count({ where: { userId: user.id } }), 1); assert.ok(old);
  assert.ok(live > 0); assert.equal(await prisma.authThrottle.count(), live);
});

test('an address with an account gets the same reply, and a different email', async () => {
  const taken = newEmail(); await prisma.user.create({ data: { email: taken, name: 'Owner', role: 'USER', password: 'unused', deletedAt: null } });
  const shape = async (email: string) => { const r = await register(email); return { status: r.status, body: r.text.replaceAll(email, 'X'), cookie: r.set.join().replace(/=[\w-]{43}/, '').replace(/Expires=[^;]+/, ''), signup: r.cookie('signup') }; };
  const [{ signup: a, ...existing }, { signup: b, ...fresh }] = [await shape(taken), await shape(newEmail())]; assert.deepEqual(existing, fresh);
  const [notice, code] = outbox.sent; assert.equal(notice.template, 'existingAccount'); assert.equal(notice.to, taken); assert.equal(code.template, 'verificationCode');
  assert.ok(!/\b\d{6}\b/.test(notice.text) && !notice.text.includes('New'), 'no code, and nothing the visitor typed');
  assert.equal((await verify(a, '123456')).text.replace(/\d/, ''), (await verify(b, wrong(lastCode()))).text.replace(/\d/, ''));
});

test('a failed email is reported, and can be retried at once', async () => {
  for (const reason of ['quota', 'rejected', 'unavailable'] as const) {
    outbox.failWith = reason; const email = newEmail(); const r = await register(email); const body = JSON.parse(r.text);
    assert.equal(r.status, 201); assert.equal(body.emailSent, false); assert.equal(body.pending.resendInSeconds, 0); assert.ok(!r.text.includes(reason));
    outbox.failWith = undefined; assert.equal(JSON.parse((await send('/register/resend', r.cookie('signup'))).text).emailSent, true);
    assert.equal((await verify(r.cookie('signup'), lastCode())).status, 201);
  }
});

test('sign-ups are limited per address and per client, also in parallel, and hash nothing when refused', async () => {
  const email = newEmail(); const replies = await Promise.all(Array.from({ length: 8 }, () => register(email)));
  assert.equal(replies.filter(r => r.status === 201).length, 5); const refused = replies.filter(r => r.status === 429); assert.equal(refused.length, 3);
  assert.ok(refused.every(r => Number(r.retryAfter) > 0 && Number(r.retryAfter) <= 3600 && !r.cookie('signup'))); assert.equal(outbox.sent.length, 5);
  // Two of the ten per client are left. A made-up forwarding header does not make a new client.
  const more = []; for (let i = 0; i < 4; i++) more.push((await register(newEmail(), {}, '', { 'X-Forwarded-For': `203.0.113.${i}` })).status);
  assert.deepEqual(more, [201, 201, 429, 429]);
  const stored = JSON.stringify(await prisma.authThrottle.findMany()); assert.ok(!stored.includes(email) && !stored.includes('127.0.0.1'));
});

test('sign-ups stop before they use up the daily email quota', async () => {
  const limit = { name: 'signup-emails', max: config.signupEmailsPerDay, windowMs: 86_400_000 };
  const used = await Promise.all(Array.from({ length: config.signupEmailsPerDay }, () => countUse(limit, 'all'))); assert.ok(used.every(u => u.allowed));
  const r = await register(newEmail()); assert.equal(r.status, 503); assert.equal(outbox.sent.length, 0);
});

test('starting again replaces the earlier sign-up of that browser', async () => {
  const first = await start(); const second = await register(newEmail(), {}, first.cookie); assert.equal(second.status, 201);
  assert.equal((await verify(first.cookie, first.code)).status, 410);
});
