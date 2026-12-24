import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { addressGroup } from '../src/lib/clientAddress.js';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';

// Nothing listens on port 1: these requests must be refused before the database is needed.
Object.assign(process.env, {
  NODE_ENV: 'test', OTP_HMAC_SECRET: randomBytes(48).toString('hex'), DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/eventora_test_unreachable', FRONTEND_URL: 'http://localhost:5173',
});
for (const name of ['EMAIL_PROVIDER', 'EMAIL_FROM', 'RESEND_API_KEY', 'SIGNUP_EMAILS_PER_DAY', 'TRUSTED_PROXIES']) delete process.env[name];
const ORIGIN = 'http://localhost:5173';
const MARKER = 'Zebra7Marker';
const logged: string[] = [];
const originalError = console.error;
let server: Server; let base: string;

before(async () => {
  const { createApp } = await import('../src/app.js');
  console.error = (...args: unknown[]) => { logged.push(args.map(String).join(' ')); };
  server = createApp({ uploadsDir: '/private/tmp/eventora-test-no-uploads' }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}`;
});
after(() => { console.error = originalError; server?.close(); });

const login = (body: string, headers: Record<string, string> = {}) =>
  fetch(base + '/api/auth/login', { method: 'POST', headers: { origin: ORIGIN, 'Content-Type': 'application/json', ...headers }, body });
const register = (name: string) => JSON.stringify({ email: 'a@example.invalid', password: MARKER, name, role: 'USER' });

test('malformed requests get a client error, and their content never reaches the logs', async () => {
  const cases: Array<[string, () => Promise<Response>, number]> = [
    ['unquoted value', () => login(`{"password":${MARKER}}`), 400],
    ['trailing text', () => login(`{"password":"${MARKER}"} ${MARKER}`), 400],
    ['oversized body', () => login(JSON.stringify({ password: MARKER.repeat(20_000) })), 413],
    ['unknown charset', () => login('{}', { 'Content-Type': 'application/json; charset=nope' }), 415],
    ['form body', () => login('password=x', { 'Content-Type': 'application/x-www-form-urlencoded' }), 415],
    ['NUL in a value', () => fetch(base + '/api/auth/register', { method: 'POST', headers: { origin: ORIGIN, 'Content-Type': 'application/json' }, body: register('a\0b') }), 400],
    ['NUL in the URL', () => fetch(base + '/api/events/a%00b'), 400],
    ['broken URL encoding', () => fetch(base + '/api/events/%ZZ'), 400],
  ];
  for (const [name, send, status] of cases) {
    const response = await send(); const body = await response.text();
    assert.equal(response.status, status, name);
    assert.ok(typeof JSON.parse(body).error === 'string' && !body.includes(MARKER), name);
  }
  assert.deepEqual(logged.filter(line => line.includes(MARKER)), []);
});

test('requests from other websites are refused', async () => {
  for (const origin of ['https://evil.example', 'null', 'http://localhost:5173.evil.example']) {
    const response = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { origin } });
    assert.equal(response.status, 403, origin); assert.equal(response.headers.get('access-control-allow-origin'), null);
  }
  const own = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { origin: ORIGIN } });
  assert.equal(own.status, 200); assert.equal(own.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal((await fetch(base + '/api/auth/logout', { method: 'POST' })).status, 403, 'a change must name its origin');
});

test('responses carry security headers and are not cached', async () => {
  for (const path of ['/health', '/api/health', '/api/missing']) {
    const { headers } = await fetch(base + path);
    assert.equal(headers.get('x-powered-by'), null); assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('x-frame-options'), 'DENY'); assert.match(headers.get('content-security-policy') ?? '', /script-src 'self';/);
    if (path.startsWith('/api')) assert.equal(headers.get('cache-control'), 'no-store');
  }
});

test('a database failure is reported without its details', async () => {
  const response = await fetch(base + '/api/health/db');
  assert.equal(response.status, 503); assert.deepEqual(await response.json(), { ok: false, db: 'error' });
});

test('the production session cookie is bound to this host and to HTTPS', () => {
  const script = `const { setSessionCookie } = await import('./src/lib/sessionCookie.ts');
    setSessionCookie({ cookie: (name, value, options) => console.log(JSON.stringify({ name, ...options })) }, 'x');`;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 15000, env: {
    PATH: process.env.PATH, NODE_ENV: 'production', FRONTEND_URL: 'https://tickets.test', DATABASE_URL: 'postgresql://app:x7Kq@127.0.0.1:1/eventora',
    OTP_HMAC_SECRET: randomBytes(48).toString('hex'), TRUSTED_PROXIES: '1', EMAIL_PROVIDER: 'resend', EMAIL_FROM: 'noreply@tickets.test', RESEND_API_KEY: 're_' + 'x'.repeat(24) } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), { name: '__Host-session', httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 30 * 86_400_000 });
});

test('limits treat an IPv6 network as one client', () => {
  assert.equal(addressGroup('203.0.113.9'), '203.0.113.9'); assert.equal(addressGroup('::ffff:203.0.113.9'), '203.0.113.9');
  const group = addressGroup('2001:db8:1:2::1'); assert.equal(group, '2001:db8:1:2::/64');
  assert.equal(addressGroup('2001:0db8:0001:0002:ffff:1:2:3'), group); assert.notEqual(addressGroup('2001:db8:1:3::1'), group);
  assert.equal(addressGroup('2001:db8::5'), '2001:db8:0:0::/64'); assert.equal(addressGroup('::1'), '0:0:0:0::/64');
});
