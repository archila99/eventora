import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Prisma } from '@prisma/client';
import { applyRuntimePrivileges, assertDataOnlyRole, RUNTIME_PRIVILEGES } from '../src/db/runtimeRole.js';
import { prisma } from '../src/lib/prisma.js';
import { cleanup, fixture, verifyDatabase } from './helpers.js';

// Applied migrations are immutable history. Change the schema with a new migration, never by editing these.
const MIGRATIONS = {
  '20250418100000_initial_schema': '4deeb5fe8f28832c3699ae09c5d8aa9fe8e578709cc1b12106c851177d43c5b8',
  '20260505102400_pending_signup_session': '7327e349804a055400a51c5a5e48ebfac1554092448101ad48cd8a84b37bcdfe',
  '20261115120000_booking_integrity': 'c3e4a9ad559d6a0eb9fb5da3c3828e7cfb6c9d0278b659f013edc8d54ec2cfac',
};
const names = async (query: Promise<Array<{ name: string }>>) => (await query).map(r => r.name).sort();

before(verifyDatabase);
after(() => prisma.$disconnect());

test('original migrations are unedited, recorded in order and finished', async () => {
  const rows = await prisma.$queryRaw<Array<{ migration_name: string; checksum: string; done: boolean }>>`
    SELECT migration_name, checksum, finished_at IS NOT NULL AND rolled_back_at IS NULL AS done
    FROM _prisma_migrations ORDER BY started_at`;
  Object.entries(MIGRATIONS).forEach(([name, checksum], i) => {
    assert.equal(createHash('sha256').update(readFileSync(`prisma/migrations/${name}/migration.sql`)).digest('hex'), checksum, name);
    assert.deepEqual(rows[i], { migration_name: name, checksum, done: true });
  });
});

test('all five CHECK constraints exist and are validated', async () => {
  assert.deepEqual(await names(prisma.$queryRaw`SELECT conname::text AS name FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace AND contype = 'c' AND convalidated`), [
    'Event_capacity_positive', 'Reservation_quantity_range', 'Reservation_status_valid', 'Ticket_sold_owner', 'Ticket_status_valid']);
});

test('the one-active-reservation rule is a valid partial unique index', async () => {
  const [row] = await prisma.$queryRaw<Array<{ unique: boolean; valid: boolean; def: string }>>`
    SELECT i.indisunique AS "unique", i.indisvalid AS valid, pg_get_indexdef(i.indexrelid) AS def
    FROM pg_index i WHERE i.indexrelid = '"Reservation_one_active_user_event"'::regclass`;
  assert.equal(row.unique, true); assert.equal(row.valid, true);
  assert.match(row.def, /\("eventId", "userId"\) WHERE \(status = 'ACTIVE'::text\)/);
});

test('foreign keys, unique constraints and booking indexes exist', async () => {
  const foreignKeys = await names(prisma.$queryRaw`SELECT conname::text AS name FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace AND contype = 'f' AND convalidated`);
  for (const key of ['AuditLog_userId', 'Event_artistId', 'Event_locationId', 'Event_timeSlotId', 'EventComment_eventId', 'EventComment_parentId',
    'EventComment_userId', 'RefreshToken_userId', 'Reservation_eventId', 'Reservation_userId', 'Ticket_eventId', 'Ticket_reservationId',
    'Ticket_userId', 'VerificationCode_reservationId', 'VerificationCode_userId']) assert.ok(foreignKeys.includes(`${key}_fkey`), key);
  const unique = await names(prisma.$queryRaw`SELECT indexrelid::regclass::text AS name FROM pg_index
    WHERE indisunique AND NOT indisprimary AND indrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)`);
  for (const key of ['User_email_key', 'RefreshToken_tokenHash_key', 'PendingSignupSession_email_key', 'Event_locationId_date_timeSlotId_key',
    'VerificationCode_reservationId_key']) assert.ok(unique.includes(`"${key}"`), key);
  const indexes = await names(prisma.$queryRaw`SELECT indexname::text AS name FROM pg_indexes WHERE schemaname = 'public'`);
  for (const key of ['Reservation_status_expiresAt_idx', 'Reservation_eventId_userId_idx', 'Ticket_eventId_status_idx', 'Ticket_reservationId_idx',
    'Ticket_userId_eventId_status_idx']) assert.ok(indexes.includes(key), key);
});

test('PostgreSQL itself rejects invalid records', async () => {
  const f = await fixture(5, 2);
  try {
    const user = f.attendees[0].id; const eventId = f.event.id; const expiresAt = new Date('2099-01-01');
    const rejects = (work: Promise<unknown>, pattern: RegExp) => assert.rejects(work, pattern);
    await rejects(prisma.event.update({ where: { id: eventId }, data: { capacity: 0 } }), /Event_capacity_positive/);
    for (const quantity of [0, 3]) await rejects(prisma.reservation.create({ data: { eventId, userId: user, quantity, expiresAt } }), /Reservation_quantity_range/);
    await rejects(prisma.reservation.create({ data: { eventId, userId: user, quantity: 1, expiresAt, status: 'PAID' } }), /Reservation_status_valid/);
    await rejects(prisma.ticket.create({ data: { eventId, status: 'FREE' } }), /Ticket_status_valid/);
    await rejects(prisma.ticket.create({ data: { eventId, status: 'SOLD', userId: user } }), /Ticket_sold_owner/);
    await rejects(prisma.ticket.create({ data: { eventId, status: 'SOLD', purchasedAt: new Date() } }), /Ticket_sold_owner/);
    await rejects(prisma.ticket.create({ data: { eventId: randomUUID() } }), /Foreign key constraint/);
    await rejects(prisma.event.create({ data: { artistId: f.artist.id, locationId: f.location.id, timeSlotId: f.slot.id, date: f.event.date, capacity: 1 } }), /Unique constraint/);
    await rejects(prisma.user.create({ data: { email: f.artist.email, name: 'x', role: 'USER', password: 'unused' } }), /Unique constraint/);
    await prisma.reservation.create({ data: { eventId, userId: user, quantity: 1, expiresAt } });
    await rejects(prisma.reservation.create({ data: { eventId, userId: user, quantity: 1, expiresAt } }), /Unique constraint/);
    // History is unrestricted: only one ACTIVE hold is limited.
    for (let i = 0; i < 2; i++) await prisma.reservation.create({ data: { eventId, userId: user, quantity: 1, expiresAt, status: 'EXPIRED' } });
  } finally { await cleanup(f); }
});

test('the runtime role can work with data but not administer or rewrite the database', async () => {
  // A temporary role on the disposable test server; dropped again below.
  const role = `eventora_test_${randomUUID().replaceAll('-', '')}`;
  await prisma.$executeRawUnsafe(`CREATE ROLE "${role}" NOLOGIN`);
  const f = await fixture(5, 1);
  // Runs one statement as the role and always rolls back.
  const as = (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE "${role}"`);
    await work(tx);
    throw new Error('ROLLED_BACK_OK');
  });
  const allowed = (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => assert.rejects(as(work), /ROLLED_BACK_OK/);
  const denied = (sql: string) => assert.rejects(as(tx => tx.$executeRawUnsafe(sql)), /permission denied|must be owner/, sql);
  try {
    // PostgreSQL 14 and older let everyone create in public; provision.sql removes that, as here.
    await prisma.$executeRaw`REVOKE CREATE ON SCHEMA public FROM PUBLIC`;
    await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO "${role}"`);
    await prisma.$transaction(tx => applyRuntimePrivileges(tx, role));
    await assertDataOnlyRole(prisma, role);

    await allowed(tx => tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${f.event.id} FOR UPDATE`);
    await allowed(tx => tx.$queryRaw`SELECT id FROM "Location" WHERE id = ${f.location.id} FOR SHARE`);
    await allowed(tx => tx.auditLog.create({ data: { action: 'TEST', entityType: 'Test', entityId: 'x' } }));
    await allowed(tx => tx.event.delete({ where: { id: f.event.id } }));
    for (const sql of ['CREATE TABLE intruder (id int)', 'ALTER TABLE "User" ADD COLUMN x int', 'DROP TABLE "Ticket"', 'TRUNCATE "Ticket"',
      'ALTER TABLE "Reservation" DROP CONSTRAINT "Reservation_quantity_range"', 'DROP INDEX "Reservation_one_active_user_event"',
      'DELETE FROM "AuditLog"', `UPDATE "AuditLog" SET action = 'x'`, 'DELETE FROM "User"', 'DELETE FROM _prisma_migrations',
      'SELECT * FROM _prisma_migrations', 'SELECT * FROM "PendingRegistration"']) await denied(sql);
  } finally {
    await cleanup(f);
    await prisma.$executeRawUnsafe(`DROP OWNED BY "${role}"`);
    await prisma.$executeRawUnsafe(`DROP ROLE "${role}"`);
  }
});

test('administrative roles are refused, and every table has a deliberate privilege entry', async () => {
  await assert.rejects(assertDataOnlyRole(prisma), /can administer the database/, 'the test owner is not a runtime role');
  await assert.rejects(assertDataOnlyRole(prisma, 'eventora_no_such_role'), /does not exist/);
  await assert.rejects(prisma.$transaction(tx => applyRuntimePrivileges(tx, 'x"; DROP')), /Unsupported runtime role/);
  assert.deepEqual(await names(prisma.$queryRaw`SELECT tablename::text AS name FROM pg_tables WHERE schemaname = 'public'`), Object.keys(RUNTIME_PRIVILEGES).sort());
});
