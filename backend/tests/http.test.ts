import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { deviceName } from '../src/lib/deviceName.js';
import { addressGroup } from '../src/lib/clientAddress.js';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { Server } from 'node:http';

// Nothing listens on port 1: these requests must be refused before the database is needed.
Object.assign(process.env, {
  NODE_ENV: 'test', OTP_HMAC_SECRET: randomBytes(48).toString('hex'), DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/eventora_test_unreachable', FRONTEND_URL: 'http://localhost:5173',
});
for (const name of ['EMAIL_PROVIDER', 'EMAIL_FROM', 'RESEND_API_KEY', 'SIGNUP_EMAILS_PER_DAY', 'TRUSTED_PROXIES', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'TURNSTILE_HOSTNAME', 'PRIVACY_CONTACT_EMAIL']) process.env[name] = ''; // Prisma would fill in missing ones from backend/.env
const ORIGIN = 'http://localhost:5173';
/** Made-up settings that production insists on. */
const PROTECTED = { TURNSTILE_SITE_KEY: '0x' + 'a'.repeat(22), TURNSTILE_SECRET_KEY: '0x' + 'b'.repeat(33), PRIVACY_CONTACT_EMAIL: 'privacy@tickets.test' };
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
const register = (name: string) => JSON.stringify({ email: 'a@example.invalid', password: MARKER, name, role: 'USER', isAdult: true, acceptsTerms: true });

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
    OTP_HMAC_SECRET: randomBytes(48).toString('hex'), TRUSTED_PROXIES: '1', EMAIL_PROVIDER: 'resend', EMAIL_FROM: 'noreply@tickets.test', RESEND_API_KEY: 're_' + 'x'.repeat(24), ...PROTECTED } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), { name: '__Host-session', httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 30 * 86_400_000 });
});

test('with the bot check on, the page may load Cloudflare as a script and a frame, and nothing else', () => {
  const script = `const { securityHeaders } = await import('./src/lib/httpSecurity.ts');
    securityHeaders({}, { setHeader: (name, value) => { if (name === 'Content-Security-Policy') console.log(value); } }, () => {});`;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 15000, env: { ...process.env, ...PROTECTED } });
  assert.equal(run.status, 0, run.stderr); const policy = new Map(run.stdout.trim().split('; ').map(d => [d.split(' ')[0], d.split(' ').slice(1).join(' ')]));
  assert.equal(policy.get('script-src'), "'self' https://challenges.cloudflare.com"); assert.equal(policy.get('frame-src'), 'https://challenges.cloudflare.com');
  assert.deepEqual([...policy].filter(([name, value]) => value.includes('cloudflare') && !['script-src', 'frame-src'].includes(name)), []); assert.equal(policy.get('connect-src'), "'self'");
});

test('limits treat an IPv6 network as one client', () => {
  assert.equal(addressGroup('203.0.113.9'), '203.0.113.9'); assert.equal(addressGroup('::ffff:203.0.113.9'), '203.0.113.9');
  const group = addressGroup('2001:db8:1:2::1'); assert.equal(group, '2001:db8:1:2::/64');
  assert.equal(addressGroup('2001:0db8:0001:0002:ffff:1:2:3'), group); assert.notEqual(addressGroup('2001:db8:1:3::1'), group);
  assert.equal(addressGroup('2001:db8::5'), '2001:db8:0:0::/64'); assert.equal(addressGroup('::1'), '0:0:0:0::/64');
});

test('sessions are labelled with a browser and system, never the full header', () => {
  const chrome = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
  for (const [header, label] of [[`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${chrome}`, 'Chrome on Mac'], [`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Edg/140.0`, 'Edge on Windows'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1', 'Safari on iPhone'],
    [`Mozilla/5.0 (Linux; Android 16) ${chrome}`, 'Chrome on Android'], ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Firefox on Linux'],
    ['curl/8 <script>', 'Unknown browser'], [undefined, 'Unknown browser']] as const) assert.equal(deviceName(header), label);
});

// GHSA-27r3-jxmh-p828 reports that bytes after a compressed body can crash body-parser before 1.20.9.
test('compressed bodies are refused before they are unpacked', async () => {
  for (const trailing of [0, 1, 70_000]) {
    const body = Buffer.concat([gzipSync('{"email":"a@example.invalid","password":"x"}'), Buffer.alloc(trailing, 1)]);
    const response = await fetch(base + '/api/auth/login', { method: 'POST', body, headers: { origin: ORIGIN, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' } });
    assert.equal(response.status, 415); await response.text();
  }
  assert.equal((await fetch(base + '/health')).status, 200);
});

test('query parameters are plain text, never objects that could reach a database filter', async () => {
  const { createApp } = await import('../src/app.js'); const app = createApp({ uploadsDir: '/private/tmp/eventora-test-no-uploads' });
  const parse = app.get('query parser fn') as (query: string) => Record<string, unknown>;
  assert.deepEqual({ ...parse('status[not]=PUBLISHED&date=2026-01-01') }, { 'status[not]': 'PUBLISHED', date: '2026-01-01' });
});

test('a visitor cannot choose their own address with X-Forwarded-For', async () => {
  const { createApp } = await import('../src/app.js'); const app = createApp({ uploadsDir: '/private/tmp/eventora-test-no-uploads' });
  const trusts = (address: string, hop: number) => (app.get('trust proxy fn') as (address: string, hop: number) => boolean)(address, hop);
  const addresses = ['203.0.113.7', '::ffff:203.0.113.7', '127.0.0.1'];
  for (const address of addresses) assert.equal(trusts(address, 0), false, 'the default trusts nobody');
  app.set('trust proxy', 1); // TRUSTED_PROXIES=1, behind Nginx
  for (const address of addresses) { assert.equal(trusts(address, 0), true); assert.equal(trusts(address, 1), false, 'only the nearest hop'); }
});
