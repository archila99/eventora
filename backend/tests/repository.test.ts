import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve('..');
const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
// Includes new files that are not committed yet, so problems surface before a commit.
const listed = git('ls-files', '--cached', '--others', '--exclude-standard', '-z');
const files = listed.stdout.split('\0').filter(f => f && existsSync(path.join(root, f)));
const text = (f: string) => readFileSync(path.join(root, f), 'utf8');
const textFiles = files.filter(f => /\.(ts|tsx|js|cjs|mjs|json|md|sql|prisma|html|css|toml|ya?ml|sh|py|conf|example|service|timer)$|(^|\/)(Dockerfile|\.[a-z.]+)$/.test(f) && !f.endsWith('package-lock.json'));

test('no secret, database dump or build cache is trackable', () => {
  assert.equal(listed.status, 0, listed.stderr); assert.ok(files.length > 50);
  const forbidden = files.filter(f => (/(^|\/)\.env/.test(f) && !f.endsWith('.env.example')) || /\.(pem|key|p12|pfx|dump|bak|tsbuildinfo|sqlite3?)$|(^|\/)\.(npmrc|pgpass)$/.test(f));
  assert.deepEqual(forbidden, []);
});

test('secret files are ignored while templates and migrations are not', () => {
  const ignored = (f: string) => git('check-ignore', '--no-index', '-q', f).status === 0;
  for (const f of ['.env', 'backend/.env', 'backend/.env.production', '.env.deploy', 'frontend/.env.local', 'backend/.env.backup-phase1', 'server.pem', '.npmrc', 'backup.age', 'eventora-backup.agekey', 'backend/.mail/x.txt', 'backend/app.pid', 'backend/app.url', 'eventora.dump']) assert.ok(ignored(f), f);
  for (const f of ['backend/.env.example', 'frontend/.env.example', 'backend/db/provision.sql', 'backend/prisma/migrations/20990101000000_backup/migration.sql']) assert.ok(!ignored(f), f);
});

test('tracked text contains no credentials', () => {
  // Assembled from parts so this file does not match itself.
  const published = ['password' + '123', 'admin@' + 'ticketbook.com', 'user@' + 'ticketbook.com'];
  const patterns: Array<[string, RegExp]> = [
    ['private key', new RegExp('-----BEGIN [A-Z ]*PRIVATE' + ' KEY-----')],
    ['provider token', /\b(AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|sk_live_[A-Za-z0-9]{16,}|re_[A-Za-z0-9]{6,}_[A-Za-z0-9]{16,})\b/],
    ['Turnstile key', /\b0x4[A-Za-z0-9_-]{18,}/],
    ['encryption key', /AGE-SECRET-KEY-1[A-Z0-9]{20,}/],
    ['assigned secret', /\b(JWT_\w*SECRET|OTP_HMAC_SECRET|\w+_TOKEN_SECRET|SEED_DEMO_PASSWORD)[ \t]*[=:][ \t]*["']?[A-Za-z0-9+/_-]{16,}/],
    // A literal password in a database URL; ${...} interpolation in tests is generated at run time.
    ['database password', /postgres(?:ql)?:\/\/[^\s:/@'"`$]+:(?!PASSWORD@)[^\s@'"`$]{6,}@/],
  ];
  for (const f of textFiles) {
    const content = text(f);
    for (const value of published) assert.ok(!content.includes(value), `${f} contains a published credential`);
    for (const [name, pattern] of patterns) assert.ok(!pattern.test(content), `${f} appears to contain a ${name}`);
  }
});

test('environment templates leave every secret empty', () => {
  const lines = text('backend/.env.example').split('\n');
  for (const name of ['DATABASE_URL', 'MIGRATION_DATABASE_URL', 'INSPECTION_DATABASE_URL', 'OTP_HMAC_SECRET', 'RESEND_API_KEY', 'TURNSTILE_SECRET_KEY', 'SEED_DEMO_PASSWORD']) assert.ok(lines.includes(`${name}=`), name);
});

test('deployment templates leave every secret empty, and the application gets no owner credentials', () => {
  const lines = (name: string) => text(`deploy/${name}.env.example`).split('\n').filter(l => l && !l.startsWith('#'));
  for (const name of ['DATABASE_URL', 'OTP_HMAC_SECRET', 'RESEND_API_KEY', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'PRIVACY_CONTACT_EMAIL']) assert.ok(lines('app').includes(`${name}=`), name);
  assert.deepEqual(lines('db'), ['POSTGRES_PASSWORD=', 'EVENTORA_MIGRATOR_PASSWORD=', 'EVENTORA_APP_PASSWORD=']);
  assert.ok(lines('migrate').includes('MIGRATION_DATABASE_URL='));
  assert.ok(!lines('app').some(l => /^(MIGRATION_|POSTGRES_|EVENTORA_)/.test(l)));
});

test('continuous integration runs every database suite', () => {
  const [, list] = /const suites = \{([\s\S]*?)\};/.exec(text('backend/scripts/run-db-tests.mjs'))!;
  const suites = [...list.matchAll(/(\w+): 'tests/g)].map(m => m[1]);
  const run = [...text('.github/workflows/ci.yml').matchAll(/suites: ([\w ]+) \}/g)].flatMap(m => m[1].trim().split(' '));
  assert.deepEqual(run.sort(), [...suites, 'browser'].sort());
});

test('schema changes cannot bypass migrations and application code cannot bypass validated settings', () => {
  for (const f of files.filter(f => f.endsWith('package.json') || f === 'Dockerfile')) assert.ok(!/db push|migrate reset|migrate dev/.test(text(f)), f);
  // Studio on the application schema shows password and token hashes and allows edits.
  for (const f of ['package.json', 'backend/package.json']) for (const command of Object.values(JSON.parse(text(f)).scripts as Record<string, string>)) {
    if (command.includes('prisma studio')) assert.match(command, /--schema db\/inspection\.prisma --hostname 127\.0\.0\.1/);
  }
  const direct = files.filter(f => f.startsWith('backend/src/') && text(f).includes('process.env'));
  // migrate.ts and asOwner.ts need the owner URL, which the running application must never hold.
  assert.deepEqual(direct.sort(), ['backend/src/cli/asOwner.ts', 'backend/src/cli/migrate.ts', 'backend/src/config/env.ts', 'backend/src/config/loadEnvFile.ts']);
});

test('the migration command reads its settings before Prisma can load backend/.env', () => {
  // Any import of a Prisma value at the top of the file would run first.
  assert.doesNotMatch(text('backend/src/cli/migrate.ts'), /^import (?!type).*@prisma\/client/m);
  assert.doesNotMatch(text('backend/src/db/runtimeRole.ts'), /^import (?!type).*@prisma\/client/m);
});

test('only the email service knows which provider sends the emails', () => {
  const mentions = files.filter(f => f.startsWith('backend/src/') && /ResendSender|api\.resend\.com/.test(text(f)));
  assert.deepEqual(mentions.sort(), ['backend/src/email/index.ts', 'backend/src/email/resendSender.ts']);
});

test('no HTTP code can reach administrator provisioning', () => {
  const importers = files.filter(f => f.startsWith('backend/src/') && /adminService|createInitialAdmin/.test(text(f)) && !f.endsWith('services/adminService.ts'));
  assert.deepEqual(importers, ['backend/src/cli/createAdmin.ts']);
});

test('only operator commands can erase an account, delete records or hand out personal data', () => {
  const importers = files.filter(f => f.startsWith('backend/src/') && /from "[^"]*(closureService|retentionService|personalDataService|asOwner)\.js"|import\("[^"]*(closureService|retentionService|personalDataService|asOwner)\.js"\)/.test(text(f)));
  assert.deepEqual(importers.sort(), ['backend/src/cli/account.ts', 'backend/src/cli/maintain.ts', 'backend/src/services/retentionService.ts']);
});
