import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import { ConfigError, parseEnv } from '../src/config/parseEnv.js';

const random = () => randomBytes(48).toString('hex');
const valid = (overrides: Record<string, string | undefined> = {}) => ({
  DATABASE_URL: 'postgresql://user@127.0.0.1:5432/eventora_dev', OTP_HMAC_SECRET: random(),
  ...overrides,
});
const production = (overrides: Record<string, string | undefined> = {}) => valid({
  NODE_ENV: 'production', FRONTEND_URL: 'https://tickets.test', TRUSTED_PROXIES: '1',
  DATABASE_URL: `postgresql://app:${random()}@db:5432/eventora`,
  EMAIL_PROVIDER: 'resend', EMAIL_FROM: 'Eventora <noreply@tickets.test>', RESEND_API_KEY: `re_${random()}`,
  TURNSTILE_SITE_KEY: `0x${random().slice(0, 22)}`, TURNSTILE_SECRET_KEY: `0x${random().slice(0, 32)}`, PRIVACY_CONTACT_EMAIL: 'privacy@tickets.test', ...overrides,
});
/** Asserts rejection names the variable and never echoes any supplied value. */
function rejects(env: Record<string, string | undefined>, expected: RegExp) {
  assert.throws(() => parseEnv(env), (error: unknown) => {
    assert.ok(error instanceof ConfigError);
    assert.match(error.message, expected);
    for (const name of ['DATABASE_URL', 'RESEND_API_KEY', 'OTP_HMAC_SECRET', 'TURNSTILE_SECRET_KEY']) {
      const value = env[name]?.trim();
      if (value) assert.ok(!`${error.message}${error.stack}${JSON.stringify(error)}`.includes(value), `${name} value leaked`);
    }
    return true;
  });
}

test('valid configuration keeps the documented defaults', () => {
  const env = valid();
  const config = parseEnv(env);
  assert.equal(config.nodeEnv, 'development');
  assert.equal(config.port, 3001); assert.equal(config.host, '127.0.0.1', 'not reachable from other computers unless asked for');
  assert.equal(config.frontendOrigin, 'http://localhost:5173');
  assert.equal(config.reservationExpiryMinutes, 10);
  assert.equal(config.trustedProxies, 0); assert.equal(config.signupEmailsPerDay, 70);
  assert.deepEqual(config.limits, { upcomingEvents: 20, upcomingEventsPerVenue: 10, newEventsPerDay: 10, daysAhead: 365, commentsPer10Minutes: 10 });
  assert.equal(parseEnv(valid({ MAX_COMMENTS_PER_10_MINUTES: '3' })).limits.commentsPer10Minutes, 3); rejects(valid({ MAX_DAYS_AHEAD: '0' }), /MAX_DAYS_AHEAD must be/);
  assert.ok(Object.isFrozen(config));
  assert.equal(parseEnv(production()).isProduction, true);
});

test('production needs real Turnstile keys for its own hostname, and tests may use the published ones', () => {
  const config = parseEnv(production()); assert.equal(config.turnstile?.hostname, 'tickets.test'); assert.equal(config.turnstile?.testKeys, false); assert.equal(config.resetEmailsPerDay, 20);
  const testSite = '1x' + '0'.repeat(20) + 'AA'; const testSecret = '1x' + '0'.repeat(31) + 'AA';
  for (const name of ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY']) {
    for (const value of [undefined, '', ' ']) rejects(production({ [name]: value }), new RegExp(`${name} is required in production`));
    rejects(production({ [name]: name.endsWith('SITE_KEY') ? testSite : testSecret }), new RegExp(`${name} must not be one of Cloudflare's test keys`));
    rejects(production({ [name]: 'not a key' }), new RegExp(`${name} must be a Cloudflare Turnstile key`)); rejects(valid({ [name]: `0x${random().slice(0, 32)}` }), /together with the other Turnstile key/);
  }
  const same = `0x${random().slice(0, 32)}`; rejects(production({ TURNSTILE_SITE_KEY: same, TURNSTILE_SECRET_KEY: same }), /must be different/);
  rejects(production({ TURNSTILE_HOSTNAME: 'other.test' }), /TURNSTILE_HOSTNAME must be the hostname of FRONTEND_URL/);
  assert.equal(parseEnv(valid()).turnstile, null); assert.equal(parseEnv(valid({ TURNSTILE_SITE_KEY: testSite, TURNSTILE_SECRET_KEY: testSecret })).turnstile?.testKeys, true);
});

test('production needs a privacy contact that can receive an answer', () => {
  assert.equal(parseEnv(production()).privacyContact, 'privacy@tickets.test'); assert.equal(parseEnv(valid()).privacyContact, null); rejects(production({ PRIVACY_CONTACT_EMAIL: '' }), /PRIVACY_CONTACT_EMAIL is required/);
  for (const value of ['nobody', 'Name <a@b.test>']) rejects(production({ PRIVACY_CONTACT_EMAIL: value }), /must be a plain email address/);
  for (const value of ['noreply@tickets.test', 'NoReply@other.test', 'privacy@example.com', 'a@mail.example.org', 'a@b.invalid']) rejects(production({ PRIVACY_CONTACT_EMAIL: value }), /must be a mailbox that somebody reads/);
});

test('missing configuration is reported by name', () => {
  rejects({}, /DATABASE_URL is required[\s\S]*OTP_HMAC_SECRET is required/); rejects({ DATABASE_URL: ' ' }, /DATABASE_URL is required/);
});

test('empty, short and placeholder secrets are rejected', () => {
  const rejected = (OTP_HMAC_SECRET: string, expected: RegExp) => rejects(valid({ OTP_HMAC_SECRET }), expected);
  for (const value of ['', '   ']) rejected(value, /OTP_HMAC_SECRET is required/);
  rejected('k7'.repeat(15) + 'x', /OTP_HMAC_SECRET must be at least 32 bytes/);
  for (const value of ['change-me-in-production', 'CHANGE_ME_'.repeat(5), 'your-own-value-goes-here-please-1234567890',
    'my-super-secret-signing-key-for-tokens-0001']) rejected(value, /OTP_HMAC_SECRET looks like a placeholder/);
  assert.doesNotThrow(() => parseEnv(valid({ OTP_HMAC_SECRET: randomBytes(16).toString('hex') })), '32 bytes is accepted');
});

test('production sends real email or does not start; tests can never send any', () => {
  for (const EMAIL_PROVIDER of [undefined, '', 'file', 'memory']) rejects(production({ EMAIL_PROVIDER }), /EMAIL_PROVIDER must be resend in production/);
  rejects(production({ RESEND_API_KEY: undefined }), /RESEND_API_KEY must be/); rejects(production({ RESEND_API_KEY: random() }), /RESEND_API_KEY must be/);
  rejects(production({ EMAIL_FROM: undefined }), /EMAIL_FROM is required/);
  for (const EMAIL_FROM of ['Eventora', 'Eventora <x>', 'a@b.test\nBcc: c@d.test', 'A <a@b.test> <c@d.test>']) rejects(production({ EMAIL_FROM }), /EMAIL_FROM must look like/);
  rejects(production({ TRUSTED_PROXIES: undefined }), /TRUSTED_PROXIES is required in production/); assert.equal(parseEnv(production()).trustedProxies, 1);
  const isolated = { NODE_ENV: 'test', DATABASE_URL: 'postgresql://u@127.0.0.1/eventora_test_x' };
  assert.deepEqual(parseEnv(valid(isolated)).email, { provider: 'memory' });
  for (const EMAIL_PROVIDER of ['resend', 'file']) rejects(production({ ...isolated, EMAIL_PROVIDER }), /EMAIL_PROVIDER must be memory/);
  assert.deepEqual(parseEnv(valid()).email, { provider: 'file' }); rejects(valid({ EMAIL_PROVIDER: 'memory' }), /only for tests/);
  rejects(valid({ EMAIL_PROVIDER: 'smtp' }), /must be resend, file or memory/); rejects(valid({ EMAIL_PROVIDER: 'resend' }), /EMAIL_FROM is required/);
});

test('production requires an exact https origin; development also allows http', () => {
  rejects(production({ FRONTEND_URL: undefined }), /FRONTEND_URL is required in production/);
  for (const FRONTEND_URL of ['http://tickets.test', 'https://tickets.test/', 'https://tickets.test/app', 'tickets.test', '*', 'https://a.test,https://b.test', 'https://u:p@a.test']) {
    rejects(production({ FRONTEND_URL }), /FRONTEND_URL must be an exact https origin/);
  }
  assert.equal(parseEnv(valid({ FRONTEND_URL: 'http://localhost:4000' })).frontendOrigin, 'http://localhost:4000');
});

test('production rejects development databases and missing or placeholder passwords', () => {
  for (const name of ['eventora_dev', 'eventora_test_local']) {
    rejects(production({ DATABASE_URL: `postgresql://app:${random()}@db/${name}` }), /must not name a development or test database/);
  }
  for (const user of ['app', 'app:PASSWORD']) {
    rejects(production({ DATABASE_URL: `postgresql://${user}@db/eventora` }), /non-placeholder password/);
  }
});

test('invalid environment names, URLs, ports, durations and expiry settings are rejected', () => {
  for (const NODE_ENV of ['prod', 'Production', 'staging']) rejects(valid({ NODE_ENV }), /NODE_ENV must be/);
  for (const DATABASE_URL of ['not a url', 'mysql://localhost/app', 'postgresql://localhost']) rejects(valid({ DATABASE_URL }), /DATABASE_URL must be a PostgreSQL URL/);
  for (const HOST of ['0.0.0.0', '::', 'localhost']) assert.equal(parseEnv(valid({ HOST })).host, HOST); for (const HOST of ['*', 'http://0.0.0.0', '10.0.0.999', 'my host']) rejects(valid({ HOST }), /HOST must be an IP address or localhost/);
  for (const PORT of ['0', '65536', '3001x', '-1', '80.5', 'NaN']) rejects(valid({ PORT }), /PORT must be a whole number/);
  for (const value of ['0', '-10', '1.5', '1441', 'ten']) rejects(valid({ RESERVATION_EXPIRY_MINUTES: value }), /RESERVATION_EXPIRY_MINUTES must be/);
});

test('the test environment only accepts isolated test databases', () => {
  rejects(valid({ NODE_ENV: 'test' }), /eventora_test_\*/);
  rejects(valid({ NODE_ENV: 'test', DATABASE_URL: `postgresql://app:${random()}@db/eventora` }), /eventora_test_\*/);
  assert.equal(parseEnv(valid({ NODE_ENV: 'test', DATABASE_URL: 'postgresql://u@127.0.0.1/eventora_test_x' })).nodeEnv, 'test');
});

test('the committed template cannot start the application until it is filled in', () => {
  rejects(dotenv.parse(readFileSync('.env.example')), /DATABASE_URL is required/);
});

test('.env is loaded before dependent constants, but never in test or production', () => {
  // A private copy of the config modules with its own .env: the developer's file is never touched.
  const dir = mkdtempSync(path.join(tmpdir(), 'eventora-config-'));
  try {
    mkdirSync(path.join(dir, 'src'));
    cpSync('src/config', path.join(dir, 'src/config'), { recursive: true });
    cpSync('src/constants.ts', path.join(dir, 'src/constants.ts'));
    symlinkSync(path.resolve('node_modules'), path.join(dir, 'node_modules'));
    writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
    const host = `db-${random()}`;
    writeFileSync(path.join(dir, '.env'), Object.entries(valid({ DATABASE_URL: `postgresql://u@${host}/x`, RESERVATION_EXPIRY_MINUTES: '37' }))
      .map(([k, v]) => `${k}=${v}`).join('\n'), { mode: 0o600 });
    const run = (env: Record<string, string>) => spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
      "const c = await import('./src/constants.ts'); console.log('expiry=' + c.RESERVATION_EXPIRY_MINUTES);"],
    { cwd: dir, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', timeout: 15000 });
    const development = run({});
    assert.equal(development.status, 0, development.stderr);
    assert.match(development.stdout, /expiry=37/);
    assert.match(run({ RESERVATION_EXPIRY_MINUTES: '5' }).stdout, /expiry=5/, 'real environment wins over the file');
    for (const NODE_ENV of ['test', 'production']) {
      const isolated = run({ NODE_ENV });
      assert.notEqual(isolated.status, 0);
      assert.match(isolated.stderr, /DATABASE_URL is required/);
      assert.ok(!isolated.stderr.includes(host));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
