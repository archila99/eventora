/** The bot check against a stand-in for Cloudflare: when it is asked, what it must say, and that nothing is sent otherwise. */
import { after, afterEach, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { emailSender } from '../src/email/index.js';
import type { MemorySender } from '../src/email/localSenders.js';
import { backgroundDone } from '../src/lib/background.js';
import { botCheck } from '../src/lib/botCheck.js';
import { prisma } from '../src/lib/prisma.js';
import { LIMITS } from '../src/services/throttleService.js';
import { send, useApi } from './harness.js';

useApi();
const outbox = emailSender as MemorySender;
const settings = { siteKey: 'public-site-key', secretKey: 'private-secret-value', hostname: 'localhost', testKeys: false };
const original = { ...botCheck };
let cloudflare: Server; let asked: Array<{ secret: string; response: string }>; let used: Set<string>;
let answer: (token: string) => { status?: number; body?: unknown; hang?: boolean };
const logged: string[] = []; const real = { warn: console.warn, error: console.error };

/** Like the real service: a token names its page and purpose, and works once. */
const genuine = (token: string) => {
  if (used.has(token)) return { body: { success: false, 'error-codes': ['timeout-or-duplicate'] } };
  used.add(token); const [state, action, hostname] = token.split('|');
  return { body: state === 'ok' ? { success: true, 'error-codes': [], action, hostname } : { success: false, 'error-codes': [state] } };
};
const token = (action = 'register', hostname = 'localhost', state = 'ok') => `${state}|${action}|${hostname}|${randomUUID()}`;
const newEmail = () => `bot_${randomUUID()}@example.invalid`;
const register = (botToken?: unknown, email = newEmail()) => send(null, 'POST', '/auth/register', { email, password: 'Quartz-lemur-42-violin', name: 'New', role: 'USER', isAdult: true, acceptsTerms: true, botToken });
const forgot = (email: string, botToken?: unknown) => send(null, 'POST', '/auth/password/forgot', { email, botToken });
const newUser = () => prisma.user.create({ data: { email: newEmail(), name: 'Bot test', role: 'USER', password: 'unused', emailVerifiedAt: new Date() } });
async function nothingHappened() { await backgroundDone(); assert.equal(outbox.sent.length, 0, 'no email'); assert.equal(await prisma.signupChallenge.count({ where: { email: { startsWith: 'bot_' } } }), 0); }

before(async () => {
  cloudflare = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const request = JSON.parse(body); asked.push(request); const reply = answer(request.response);
    if (reply.hang) return;
    res.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json' }).end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
  }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => cloudflare.once('listening', resolve));
  for (const level of ['warn', 'error'] as const) console[level] = (...args: unknown[]) => { logged.push(args.join(' ')); };
});
beforeEach(() => { asked = []; used = new Set(); answer = genuine; outbox.sent.length = 0; Object.assign(botCheck, { settings, url: `http://127.0.0.1:${(cloudflare.address() as AddressInfo).port}/`, timeoutMs: 300 }); });
afterEach(async () => {
  Object.assign(botCheck, original); await backgroundDone();
  await prisma.signupChallenge.deleteMany({ where: { email: { startsWith: 'bot_' } } });
  await prisma.auditLog.deleteMany({ where: { user: { email: { startsWith: 'bot_' } } } }); await prisma.user.deleteMany({ where: { email: { startsWith: 'bot_' } } });
});
after(() => { Object.assign(console, real); cloudflare?.closeAllConnections(); cloudflare?.close(); });

test('a solved challenge starts a sign-up, once', async () => {
  const good = token(); const reply = await register(good); assert.equal(reply.status, 201, JSON.stringify(reply.body)); assert.equal(outbox.sent.length, 1);
  assert.deepEqual(asked, [{ secret: settings.secretKey, response: good }], 'and Cloudflare is told nothing about the person');
  const again = await register(good); assert.equal(again.status, 400); assert.equal(again.body.code, 'BOT_CHECK'); assert.equal(outbox.sent.length, 1);
});

test('missing, invalid, expired and foreign tokens send nothing', async () => {
  for (const [name, value] of [['missing', undefined], ['empty', ''], ['invalid', token('register', 'localhost', 'invalid-input-response')], ['expired', token('register', 'localhost', 'timeout-or-duplicate')],
    ['another website', token('register', 'evil.example')], ['another purpose', token('password_reset')], ['no purpose', token('')]] as const) {
    const reply = await register(value); assert.equal(reply.status, 400, name); assert.equal(reply.body.code, 'BOT_CHECK', name);
  }
  for (const malformed of ['x'.repeat(2049), 5, { a: 1 }]) assert.equal((await register(malformed)).status, 400);
  assert.equal(asked.length, 5, 'what is obviously wrong is not sent to Cloudflare'); await nothingHappened();
});

test('when Cloudflare is slow, broken or refuses our key, nothing is sent', async () => {
  const user = await newUser();
  const cases: Array<[string, ReturnType<typeof answer>]> = [['timeout', { hang: true }], ['failure', { status: 500, body: 'oops' }], ['nonsense', { body: '"yes"' }], ['our key', { body: { success: false, 'error-codes': ['invalid-input-secret'] } }], ['their error', { body: { success: false, 'error-codes': ['internal-error'] } }]];
  for (const [name, reply] of cases) {
    answer = () => reply; const r = await register(token()); assert.equal(r.status, 503, name); assert.match(r.body.error, /not available at the moment/);
    assert.equal((await forgot(user.email, token('password_reset'))).status, 503, name); await prisma.authThrottle.deleteMany();
  }
  botCheck.url = 'http://127.0.0.1:1/'; assert.equal((await register(token())).status, 503, 'unreachable'); await nothingHappened();
});

test('a password reset needs its own challenge, and never shows whether an account exists', async () => {
  const user = await newUser(); const unknown = newEmail();
  for (const email of [user.email, unknown]) { assert.equal((await forgot(email)).status, 400); assert.equal((await forgot(email, token('register'))).status, 400); }
  await nothingHappened();
  const replies = [await forgot(user.email, token('password_reset')), await forgot(unknown, token('password_reset'))]; assert.deepEqual(replies[0], replies[1]); assert.equal(replies[0].status, 202);
  await backgroundDone(); assert.deepEqual(outbox.sent.map(m => m.to), [user.email]);
});

test('a solved challenge gives no unlimited emails: codes, addresses and the whole site have limits', async () => {
  // The browser that passed may ask for three codes in all (see signup.test.ts). Any other gets nothing.
  assert.equal((await register(token())).status, 201); assert.equal((await send(null, 'POST', '/auth/register/resend')).status, 410); assert.equal(outbox.sent.length, 1);
  // The limit per client is checked before Cloudflare is asked.
  await prisma.authThrottle.deleteMany(); asked = [];
  for (let i = 0; i < 10; i++) await register(token('password_reset')); assert.equal((await register(token())).status, 429); assert.equal(asked.length, 10);
  // Failed challenges don't use up the limit of the person whose address was typed.
  await prisma.authThrottle.deleteMany(); const user = await newUser();
  for (let i = 0; i < 5; i++) await forgot(user.email, 'bad|x|y'); assert.equal((await forgot(user.email, token('password_reset'))).status, 202);
  await backgroundDone(); outbox.sent.length = 0; await prisma.authThrottle.deleteMany();
  const { max } = LIMITS.resetEmails; (LIMITS.resetEmails as { max: number }).max = 1;
  try {
    const people = [await newUser(), await newUser()]; const replies = [];
    for (const p of people) { replies.push(await forgot(p.email, token('password_reset'))); await backgroundDone(); }
    assert.deepEqual(replies[0], replies[1], 'reaching the limit of the site is not visible'); assert.equal(outbox.sent.length, 1); assert.ok(logged.some(l => l.includes('reset_email_limit_reached')));
  } finally { (LIMITS.resetEmails as { max: number }).max = max; }
});

test('the page learns the public key only, and the logs hold neither token nor secret', async () => {
  const { body } = await send(null, 'GET', '/config'); assert.deepEqual(body, { turnstileSiteKey: settings.siteKey, privacyContact: null });
  assert.ok(logged.some(l => l.includes('bot_check_refused')) && logged.some(l => l.includes('bot_check_unavailable')));
  assert.deepEqual(logged.filter(l => l.includes(settings.secretKey) || /\|(register|password_reset)\|/.test(l) || l.includes('@example.invalid')), []);
});
