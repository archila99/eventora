import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { Prisma } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { createApp } from '../src/app.js';
import { AdminProvisioningError, createInitialAdmin } from '../src/services/adminService.js';
import { ORIGIN, verifyDatabase } from './helpers.js';

const password = 'Quartz-lemur-42-violin';
const input = (n = 0) => ({ email: `  Chief.${n}@Example.INVALID `, name: ' Chief ', password });
let server: Server; let base: string;
let failAudit = false;
prisma.$use((params: Prisma.MiddlewareParams, next) => {
  if (failAudit && params.model === 'AuditLog' && params.action === 'create') throw new Error('CONTROLLED_TEST_FAILURE');
  return next(params);
});

async function removeOwnedRows() {
  await verifyDatabase();
  const users = await prisma.user.findMany({ where: { email: { endsWith: '@example.invalid' } }, select: { id: true } });
  const ids = users.map(u => u.id);
  await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: ids } }, { entityId: { in: ids } }] } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}
before(async () => {
  await verifyDatabase();
  assert.equal(await prisma.user.count({ where: { role: 'ADMIN' } }), 0, 'suite needs a database without administrators');
  server = createApp({ uploadsDir: '/private/tmp/eventora-test-no-uploads' }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}/api`;
});
afterEach(async () => { failAudit = false; await removeOwnedRows(); });
after(async () => { server?.close(); await prisma.$disconnect(); });

test('creates a normalised, verified administrator with a scrypt hash and one audit record', async () => {
  const admin = await createInitialAdmin(input());
  assert.deepEqual(Object.keys(admin).sort(), ['email', 'id', 'name'], 'the hash is not returned');
  const row = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
  assert.equal(row.email, 'chief.0@example.invalid'); assert.equal(row.name, 'Chief'); assert.equal(row.role, 'ADMIN');
  assert.ok(row.emailVerifiedAt); assert.match(row.password, /^\$scrypt\$ln=15,r=8,p=3\$/);
  const logs = await prisma.auditLog.findMany({ where: { entityId: admin.id } });
  assert.deepEqual(logs.map(l => l.action), ['ADMIN_PROVISIONED']);
  assert.ok(!logs[0].details!.includes(password) && !logs[0].details!.includes(row.password));
  const login = await fetch(base + '/auth/login', { method: 'POST', headers: { origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: admin.email, password }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await fetch(base + '/admin/events', { headers: { cookie } })).status, 200);
});

test('invalid emails, names and weak passwords create nothing', async () => {
  for (const bad of [{ email: 'not-an-email' }, { email: '' }, { name: '  ' }, { password: 'Shrt-1x' }, { password: 'x'.repeat(80) }, { password: 'Quartz-violin-' }, { password: 'Quartzviolin42' }]) {
    await assert.rejects(createInitialAdmin({ ...input(), ...bad }), AdminProvisioningError);
  }
  assert.equal(await prisma.user.count({ where: { role: 'ADMIN' } }), 0);
});

test('a second administrator is refused, even if the first is deactivated', async () => {
  const first = await createInitialAdmin(input(1));
  await assert.rejects(createInitialAdmin(input(2)), /already exists/);
  await prisma.user.update({ where: { id: first.id }, data: { deletedAt: new Date() } });
  await assert.rejects(createInitialAdmin(input(2)), /already exists/);
  assert.equal(await prisma.user.count({ where: { role: 'ADMIN' } }), 1);
});

test('an existing account is never promoted or overwritten', async () => {
  const user = await prisma.user.create({ data: { email: 'chief.0@example.invalid', name: 'User', role: 'USER', password: 'unused' } });
  await assert.rejects(createInitialAdmin(input()), /already belongs/);
  const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  assert.equal(after.role, 'USER'); assert.equal(after.password, 'unused');
});

test('concurrent provisioning creates exactly one administrator', async () => {
  for (let round = 0; round < 5; round++) {
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => createInitialAdmin(input(i))));
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    for (const r of results) if (r.status === 'rejected') assert.match(String(r.reason), /already exists/);
    assert.equal(await prisma.user.count({ where: { role: 'ADMIN' } }), 1);
    assert.equal(await prisma.auditLog.count({ where: { action: 'ADMIN_PROVISIONED' } }), 1);
    await removeOwnedRows();
  }
});

test('an audit failure rolls the administrator back', async () => {
  failAudit = true;
  await assert.rejects(createInitialAdmin(input()), /CONTROLLED_TEST_FAILURE/);
  assert.equal(await prisma.user.count({ where: { role: 'ADMIN' } }), 0);
});

test('public registration cannot request or smuggle the ADMIN role', async () => {
  const email = `${randomUUID()}@example.invalid`;
  for (const role of ['ADMIN', 'admin', ['ADMIN'], null, undefined]) {
    const r = await fetch(base + '/auth/register', { method: 'POST', headers: { origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, name: 'x', role, isAdult: true, acceptsTerms: true }) });
    assert.equal(r.status, 400);
  }
  assert.equal(await prisma.signupChallenge.count({ where: { email } }), 0);
  assert.equal(await prisma.user.count({ where: { email } }), 0);
});

test('the seed command refuses the test database', () => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/seed-dev.ts', '--confirm', 'eventora_dev'],
    { env: { ...process.env, NODE_ENV: 'development' }, encoding: 'utf8', timeout: 15000 });
  assert.equal(r.status, 1); assert.match(r.stderr, /must name the eventora_dev database/);
});
