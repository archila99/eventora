import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';

// Never fall back to DATABASE_URL or load the application's .env into process.env.
const raw = process.env.TEST_DATABASE_URL;
if (!raw) throw new Error('Set TEST_DATABASE_URL to a dedicated eventora_test_* PostgreSQL database.');
const url = new URL(raw);
const database = decodeURIComponent(url.pathname.slice(1));
if (!['postgres:', 'postgresql:'].includes(url.protocol) || !/^eventora_test_[a-z0-9_]+$/.test(database)) {
  throw new Error('Refusing tests: database name must match eventora_test_[a-z0-9_]+.');
}
if (url.searchParams.has('options') || url.searchParams.has('schema') && url.searchParams.get('schema') !== 'public') {
  throw new Error('Use a dedicated database, not search-path/schema isolation.');
}
const identity = (value) => {
  const u = new URL(value);
  return `${u.hostname}:${u.port || '5432'}${u.pathname}`;
};
let developmentUrl;
try { developmentUrl = dotenv.parse(readFileSync('.env')).DATABASE_URL; } catch {}
if ([process.env.DATABASE_URL, developmentUrl].some(value => value && identity(value) === identity(raw))) {
  throw new Error('Refusing tests against the configured application database.');
}
const db = new PrismaClient({ datasources: { db: { url: raw } } });
try {
  const [row] = await db.$queryRaw`SELECT current_database() AS name, current_schema() AS schema,
    shobj_description(oid, 'pg_database') AS purpose FROM pg_database WHERE datname = current_database()`;
  if (row.name !== database || row.schema !== 'public' || row.purpose !== 'eventora isolated integration tests') {
    throw new Error('Database identity/purpose check failed. Mark only a newly created dedicated test database.');
  }
  console.log(`Verified isolated database: ${database}`);
  // Dates are stored in UTC. A server in another time zone reveals code that forgets it.
  await db.$executeRawUnsafe(`ALTER DATABASE "${database}" SET timezone TO 'Asia/Kolkata'`);
} finally { await db.$disconnect(); }
// Application settings are set here explicitly so none can leak in from the caller's shell.
const env = { ...process.env, DATABASE_URL: raw, EVENTORA_TEST_DATABASE_VERIFIED: database, NODE_ENV: 'test',
  // A fresh key per run: tests never share one with development or production.
  OTP_HMAC_SECRET: randomBytes(48).toString('hex') };
// Emptied, not deleted: importing Prisma loads backend/.env and fills in every setting that is missing.
for (const name of ['HOST', 'PORT', 'FRONTEND_URL', 'RESERVATION_EXPIRY_MINUTES', 'MAX_UPCOMING_EVENTS_PER_ARTIST',
  'MAX_UPCOMING_EVENTS_PER_VENUE', 'MAX_NEW_EVENTS_PER_DAY', 'MAX_DAYS_AHEAD', 'MAX_COMMENTS_PER_10_MINUTES', 'MIGRATION_DATABASE_URL', 'INSPECTION_DATABASE_URL',
  // Tests keep emails in memory and must not even hold a key that could send one.
  'EMAIL_PROVIDER', 'EMAIL_FROM', 'RESEND_API_KEY', 'SIGNUP_EMAILS_PER_DAY', 'RESET_EMAILS_PER_DAY', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'TURNSTILE_HOSTNAME', 'PRIVACY_CONTACT_EMAIL', 'TRUSTED_PROXIES', 'SEED_DEMO_PASSWORD']) env[name] = '';
function run(args, options = {}) {
  const result = spawnSync(process.execPath, args, { env, stdio: 'inherit', timeout: 600000, ...options });
  if (result.status !== 0) process.exit(result.status || 1);
}
run(['node_modules/prisma/build/index.js', 'migrate', 'deploy']);
if (process.argv[2] === 'browser') {
  // Another port lets two parts run side by side, each with its own database.
  const origin = `http://127.0.0.1:${Number(process.env.E2E_PORT) || 3997}`;
  const dist = mkdtempSync(path.join(tmpdir(), 'eventora-browser-tests-'));
  process.on('exit', () => rmSync(dist, { recursive: true, force: true }));
  run(['node_modules/vite/bin/vite.js', 'build', '--outDir', dist, '--logLevel', 'warn'], { cwd: '../frontend', env: { ...env, NODE_ENV: 'production', VITE_API_URL: origin } });
  // Made-up keys turn the bot check on. The browser and the server both use a stand-in for Cloudflare.
  Object.assign(env, { TURNSTILE_SITE_KEY: '0x' + 'a'.repeat(22), TURNSTILE_SECRET_KEY: '0x' + 'b'.repeat(33), PRIVACY_CONTACT_EMAIL: 'privacy@eventora.test' });
  Object.assign(env, { FRONTEND_URL: origin, E2E_BASE_URL: origin, E2E_FRONTEND_DIR: dist });
  run(['node_modules/@playwright/test/cli.js', 'test', '--config', 'e2e/playwright.config.ts', ...process.argv.slice(3)], { cwd: '..' });
  process.exit(0);
}
// Optional suite names narrow the run, e.g. `run-db-tests.mjs concurrency`.
const suites = { concurrency: 'tests/concurrency.test.ts', admin: 'tests/admin.test.ts', database: 'tests/database.test.ts', auth: 'tests/auth.test.ts',
  authorization: 'tests/authorization.test.ts', lifecycle: 'tests/lifecycle.test.ts', moderation: 'tests/moderation.test.ts', accounts: 'tests/accounts.test.ts', integrity: 'tests/integrity.test.ts', permissions: 'tests/permissions.test.ts', paging: 'tests/paging.test.ts', scale: 'tests/scale.test.ts', resilience: 'tests/resilience.test.ts', search: 'tests/search.test.ts', slots: 'tests/slots.test.ts', photos: 'tests/photos.test.ts', upgrade: 'tests/upgrade.test.ts', signup: 'tests/signup.test.ts', password: 'tests/passwordReset.test.ts', botcheck: 'tests/botCheck.test.ts', retention: 'tests/retention.test.ts' };
const selected = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(suites);
if (selected.some(name => !suites[name])) throw new Error(`Unknown suite. Choose from: ${Object.keys(suites).join(', ')}.`);
run(['--import', 'tsx', '--test', '--test-concurrency=1', ...selected.map(name => suites[name])]);
