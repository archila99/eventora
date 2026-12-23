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
  DATABASE_URL: 'postgresql://user@127.0.0.1:5432/eventora_dev',
  JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), ...overrides,
});
const production = (overrides: Record<string, string | undefined> = {}) => valid({
  NODE_ENV: 'production', FRONTEND_URL: 'https://tickets.test',
  DATABASE_URL: `postgresql://app:${random()}@db:5432/eventora`, ...overrides,
});
/** Asserts rejection names the variable and never echoes any supplied value. */
function rejects(env: Record<string, string | undefined>, expected: RegExp) {
  assert.throws(() => parseEnv(env), (error: unknown) => {
    assert.ok(error instanceof ConfigError);
    assert.match(error.message, expected);
    for (const name of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'DATABASE_URL', 'ACCESS_TOKEN_SECRET', 'JWT_SECRET']) {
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
  assert.equal(config.port, 3001);
  assert.equal(config.frontendOrigin, 'http://localhost:5173');
  assert.equal(config.accessTokenTtlMs, 15 * 60_000);
  assert.equal(config.refreshTokenTtlMs, 7 * 86_400_000);
  assert.equal(config.reservationExpiryMinutes, 10);
  assert.equal(config.accessTokenSecret, env.JWT_ACCESS_SECRET);
  assert.ok(Object.isFrozen(config));
  assert.equal(parseEnv(production()).isProduction, true);
});

test('missing configuration reports every required variable at once', () => {
  rejects({}, /DATABASE_URL is required[\s\S]*JWT_ACCESS_SECRET is required[\s\S]*JWT_REFRESH_SECRET is required/);
});

test('empty, short, placeholder and identical secrets are rejected', () => {
  for (const name of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    for (const value of ['', '   ']) rejects(valid({ [name]: value }), new RegExp(`${name} must not be empty`));
    rejects(valid({ [name]: 'k7'.repeat(15) + 'x' }), new RegExp(`${name} must be at least 32 bytes`));
    for (const value of ['change-me-in-production', 'CHANGE_ME_'.repeat(5), 'change-me-refresh-different-from-access',
      'your-own-value-goes-here-please-1234567890', 'my-super-secret-signing-key-for-tokens-0001', 'refresh-secret-change-me']) {
      rejects(valid({ [name]: value }), new RegExp(`${name} looks like a placeholder`));
    }
  }
  const same = random();
  rejects(valid({ JWT_ACCESS_SECRET: same, JWT_REFRESH_SECRET: ` ${same} ` }), /must differ from JWT_ACCESS_SECRET/);
  assert.doesNotThrow(() => parseEnv(valid({ JWT_ACCESS_SECRET: randomBytes(16).toString('hex') })), '32 bytes is accepted');
});

test('legacy secret names are not used as fallbacks', () => {
  rejects(valid({ JWT_ACCESS_SECRET: undefined, JWT_REFRESH_SECRET: undefined,
    ACCESS_TOKEN_SECRET: random(), REFRESH_TOKEN_SECRET: random(), JWT_SECRET: random() }),
  /JWT_ACCESS_SECRET is required[\s\S]*no longer supported/);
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
  for (const PORT of ['0', '65536', '3001x', '-1', '80.5', 'NaN']) rejects(valid({ PORT }), /PORT must be a whole number/);
  for (const value of ['0m', '900', '15 minutes', '-5m', '25h', '30s']) rejects(valid({ ACCESS_TOKEN_EXPIRES_IN: value }), /ACCESS_TOKEN_EXPIRES_IN must be a duration/);
  for (const value of ['0d', '91d', 'forever']) rejects(valid({ REFRESH_TOKEN_EXPIRES_IN: value }), /REFRESH_TOKEN_EXPIRES_IN must be a duration/);
  rejects(valid({ ACCESS_TOKEN_EXPIRES_IN: '2h', REFRESH_TOKEN_EXPIRES_IN: '1h' }), /must be longer than/);
  for (const value of ['0', '-10', '1.5', '1441', 'ten']) rejects(valid({ RESERVATION_EXPIRY_MINUTES: value }), /RESERVATION_EXPIRY_MINUTES must be/);
});

test('the test environment only accepts isolated test databases', () => {
  rejects(valid({ NODE_ENV: 'test' }), /eventora_test_\*/);
  rejects(valid({ NODE_ENV: 'test', DATABASE_URL: `postgresql://app:${random()}@db/eventora` }), /eventora_test_\*/);
  assert.equal(parseEnv(valid({ NODE_ENV: 'test', DATABASE_URL: 'postgresql://u@127.0.0.1/eventora_test_x' })).nodeEnv, 'test');
});

test('the committed template cannot start the application until it is filled in', () => {
  rejects(dotenv.parse(readFileSync('.env.example')), /JWT_ACCESS_SECRET must not be empty/);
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
    const access = random();
    writeFileSync(path.join(dir, '.env'), Object.entries(valid({ JWT_ACCESS_SECRET: access, RESERVATION_EXPIRY_MINUTES: '37' }))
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
      assert.match(isolated.stderr, /JWT_ACCESS_SECRET is required/);
      assert.ok(!isolated.stderr.includes(access));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
