import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { Prisma } from '@prisma/client';
import { applyRuntimePrivileges, assertDataOnlyRole, RUNTIME_PRIVILEGES } from '../src/db/runtimeRole.js';
import { prisma } from '../src/lib/prisma.js';
import { lockUser } from '../src/lib/locks.js';
import { insertSession } from '../src/services/sessionService.js';
import { cleanup, fixture, verifyDatabase } from './helpers.js';

// Applied migrations are immutable history. Change the schema with a new migration, never by editing these.
const MIGRATIONS = {
  '20250418100000_initial_schema': '4deeb5fe8f28832c3699ae09c5d8aa9fe8e578709cc1b12106c851177d43c5b8',
  '20260505102400_pending_signup_session': '7327e349804a055400a51c5a5e48ebfac1554092448101ad48cd8a84b37bcdfe',
  '20261115120000_booking_integrity': 'c3e4a9ad559d6a0eb9fb5da3c3828e7cfb6c9d0278b659f013edc8d54ec2cfac',
  '20261224120000_sessions': 'ec175181cf3e9e3613975db49064f34d051880385850a8045a97b03eb423bf08',
  '20261224130000_signup_challenges': '5e7d57bcdafab39cd91f3c34593d882ef19e91b846988c8edd82a8cc8b9a1c8a',
  '20261224140000_password_reset': '80e9b9a66ffd762d6b565489cca52b1d482c4ab268b513683bb2a560e7a81136',
  '20261224150000_account_rules': '790a7b9ca71e26f6152d6d4a835c83fca08f915197f7e8975f1dfa6735ae40e3',
  '20261224160000_drop_unused_auth_tables': '7af4fc1415ca8922d7a68056314d6d9cd21fbf9134f1804e0652013cdf6be0f6',
  '20261225180000_event_lifecycle': '3a966f303ad75b2634871c0b402d5b63ff209b1aa60389a58094a028eedbe4ac',
  '20261225190000_event_visibility': 'aa3b6b6b364d370d944fefe68ee2fc8075d87bc619a4dc53941084097183330b',
  '20261225200000_comment_moderation': '2df6284d6be6806481c6fbe19e744678e1abe81a980cde890311ae0308f01811',
  '20261225210000_domain_integrity': 'f7d3eb87a88d961efaca720a1f9e785ee13591551e47a00137b162e2339d3e26',
  '20261225220000_list_indexes': '2e847cee7a9b810c7555868cd70057f41793b20636e76d24070d75ecfa605d4b',
  '20261227160000_account_closure': '1c6d62761bfe002a4a794cc048e4da4747d6d02fd9ade1feb75a0ba2706c824d',
  '20261229200000_event_photos': '302efd0c96c25f79bcbbc4795837172ab0f933097d01b8af232594619cbbd1e3',
};
const names = async (query: Promise<Array<{ name: string }>>) => (await query).map(r => r.name).sort();

before(verifyDatabase);
after(() => prisma.$disconnect());

test('migrations are unedited, recorded in order and finished', async () => {
  const rows = await prisma.$queryRaw<Array<{ migration_name: string; checksum: string; done: boolean }>>`
    SELECT migration_name, checksum, finished_at IS NOT NULL AND rolled_back_at IS NULL AS done
    FROM _prisma_migrations ORDER BY started_at`;
  Object.entries(MIGRATIONS).forEach(([name, checksum], i) => {
    assert.equal(createHash('sha256').update(readFileSync(`prisma/migrations/${name}/migration.sql`)).digest('hex'), checksum, name);
    assert.deepEqual(rows[i], { migration_name: name, checksum, done: true });
  });
});

test('all CHECK constraints exist and are validated', async () => {
  assert.deepEqual(await names(prisma.$queryRaw`SELECT conname::text AS name FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace AND contype = 'c' AND convalidated`), [
    'EventComment_hiding_complete', 'EventPhoto_size', 'Event_cancellation_complete', 'Event_capacity_positive', 'Event_hiding_complete', 'Event_status_valid', 'Event_times_ordered', 'Location_capacity_positive', 'Reservation_cancellation_reason', 'Reservation_quantity_range',
    'Reservation_status_valid', 'Ticket_refund_details', 'Ticket_sold_owner', 'Ticket_status_valid', 'TimeSlot_times_valid', 'User_anonymised_complete', 'User_closure_valid', 'User_email_normalised', 'User_role_valid']);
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
  for (const key of ['AuditLog_userId', 'Event_artistId', 'Event_cancelledById', 'Event_hiddenById', 'Event_locationId', 'Event_timeSlotId', 'EventComment_eventId', 'EventComment_hiddenById', 'EventComment_parentId',
    'EventComment_userId', 'EventPhoto_artistId', 'EventPhoto_eventId', 'PasswordResetToken_userId', 'Reservation_eventId', 'Reservation_userId', 'Session_userId', 'Ticket_eventId', 'Ticket_reservationId',
    'Ticket_userId', 'VerificationCode_reservationId', 'VerificationCode_userId']) assert.ok(foreignKeys.includes(`${key}_fkey`), key);
  const unique = await names(prisma.$queryRaw`SELECT indexrelid::regclass::text AS name FROM pg_index
    WHERE indisunique AND NOT indisprimary AND indrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)`);
  for (const key of ['User_email_key', 'Session_tokenHash_key', 'SignupChallenge_secretHash_key', 'PasswordResetToken_tokenHash_key',
    'VerificationCode_reservationId_key']) assert.ok(unique.includes(`"${key}"`), key);
  const indexes = await names(prisma.$queryRaw`SELECT indexname::text AS name FROM pg_indexes WHERE schemaname = 'public'`);
  for (const key of ['Reservation_status_expiresAt_idx', 'Reservation_eventId_userId_idx', 'Ticket_eventId_status_idx', 'Ticket_reservationId_idx',
    'Ticket_userId_eventId_status_idx']) assert.ok(indexes.includes(key), key);
});

test('the list indexes are valid, sorted as the lists are, and usable for every status', async () => {
  const rows = await prisma.$queryRaw<Array<{ name: string; valid: boolean; def: string }>>`
    SELECT c.relname::text AS name, i.indisvalid AND i.indisready AS valid, pg_get_indexdef(c.oid) AS def FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE c.relname IN ('Event_startsAt_id_idx', 'Reservation_userId_createdAt_idx', 'AuditLog_createdAt_idx') ORDER BY name`;
  assert.ok(rows.every(r => r.valid));
  assert.deepEqual(rows.map(r => r.def.replace(/^.* USING /, '')), ['btree ("createdAt")', 'btree ("startsAt", id)', 'btree ("userId", "createdAt")']);
  const invalid = await prisma.$queryRaw`SELECT indexrelid::regclass::text FROM pg_index WHERE NOT indisvalid`; assert.deepEqual(invalid, []);
});

test('the Prisma schema and the migrations describe the same tables', () => {
  const { DATABASE_URL } = process.env;
  const { stdout, status } = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'diff', '--from-url', DATABASE_URL!, '--to-schema-datamodel', 'prisma/schema.prisma', '--script'], { encoding: 'utf8' });
  assert.equal(status, 0);
  // The old column is known and kept on purpose: see DATABASE.md.
  assert.deepEqual(stdout.split('\n').filter(line => line.trim() && !line.startsWith('--')), ['ALTER TABLE "VerificationCode" DROP COLUMN "code";']);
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
    await rejects(prisma.event.create({ data: { artistId: f.attendees[0].id, locationId: f.location.id, timeSlotId: f.slot.id, date: f.event.date, startsAt: f.event.startsAt, endsAt: f.event.endsAt, capacity: 1 } }), /Event_venue_free/);
    await rejects(prisma.event.update({ where: { id: eventId }, data: { endsAt: f.event.startsAt } }), /Event_times_ordered/);
    await rejects(prisma.event.update({ where: { id: eventId }, data: { status: 'HIDDEN' } }), /Event_status_valid/);
    await rejects(prisma.event.update({ where: { id: eventId }, data: { status: 'CANCELLED', cancelledAt: new Date() } }), /Event_cancellation_complete/);
    await rejects(prisma.event.update({ where: { id: eventId }, data: { hiddenAt: new Date(), hiddenById: f.admin.id } }), /Event_hiding_complete/);
    const parent = await prisma.eventComment.create({ data: { eventId, userId: user, content: 'x' } });
    const reply = await prisma.eventComment.create({ data: { eventId, userId: f.artist.id, content: 'y', parentId: parent.id } });
    await rejects(prisma.eventComment.update({ where: { id: parent.id }, data: { hiddenAt: new Date() } }), /EventComment_hiding_complete/);
    await rejects(prisma.eventComment.delete({ where: { id: parent.id } }), /Foreign key constraint/);
    await prisma.eventComment.delete({ where: { id: reply.id } });
    await rejects(prisma.ticket.create({ data: { eventId, refundedAt: new Date(), refundReason: 'ADMIN_REFUND' } }), /Ticket_refund_details/);
    await rejects(prisma.reservation.create({ data: { eventId, userId: user, quantity: 1, expiresAt, status: 'CANCELLED' } }), /Reservation_cancellation_reason/);
    await rejects(prisma.user.create({ data: { email: f.artist.email, name: 'x', role: 'USER', password: 'unused' } }), /Unique constraint/);
    await rejects(prisma.user.update({ where: { id: user }, data: { role: 'SUPERUSER' } }), /User_role_valid/);
    for (const email of [f.artist.email.toUpperCase(), ` ${f.artist.email}`]) await rejects(prisma.user.create({ data: { email, name: 'x', role: 'USER', password: 'unused' } }), /User_email_normalised/);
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
    await allowed(async tx => {
      await lockUser(tx, f.artist.id); await insertSession(tx, f.artist.id, 'Test');
      assert.equal((await tx.session.deleteMany({ where: { userId: f.artist.id } })).count, 1);
    });
    for (const change of [{ capacity: 7 }, { status: 'APPROVED' }]) await allowed(tx => tx.event.update({ where: { id: f.event.id }, data: change }));
    for (const sql of ['CREATE TABLE intruder (id int)', 'ALTER TABLE "User" ADD COLUMN x int', 'DROP TABLE "Ticket"', 'TRUNCATE "Ticket"',
      'ALTER TABLE "Reservation" DROP CONSTRAINT "Reservation_quantity_range"', 'DROP INDEX "Reservation_one_active_user_event"',
      'DELETE FROM "AuditLog"', `UPDATE "AuditLog" SET action = 'x'`, 'DELETE FROM "User"', 'DELETE FROM "Event"', 'DELETE FROM "EventComment"', 'DELETE FROM "Reservation"', 'DELETE FROM "Ticket"', 'DELETE FROM "Location"', 'DELETE FROM "TimeSlot"', 'DELETE FROM _prisma_migrations',
      'SELECT * FROM _prisma_migrations', 'DROP TABLE "Session"']) await denied(sql);
  } finally {
    await cleanup(f);
    await prisma.$executeRawUnsafe(`DROP OWNED BY "${role}"`);
    await prisma.$executeRawUnsafe(`DROP ROLE "${role}"`);
  }
});

test('the inspection role can read only what the inspection schema shows, and can change nothing', async () => {
  const role = `eventora_test_${randomUUID().replaceAll('-', '')}`;
  const statements = readFileSync('db/inspection.sql', 'utf8').split('-- Access.')[1].replace(/--.*$/gm, '').split('\n').slice(1).join('\n')
    .replaceAll('eventora_inspector', `"${role}"`).split(';').map(s => s.trim()).filter(Boolean);
  // Model name -> its real columns. Relation fields are the ones whose type is another model.
  const models = new Map([...readFileSync('db/inspection.prisma', 'utf8').matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map(m => [m[1],
    [...m[2].matchAll(/^  (\w+)\s+(?:String|Int|Boolean|DateTime)\b/gm)].map(f => f[1]).sort()]));
  await prisma.$executeRawUnsafe(`CREATE ROLE "${role}"`);
  const f = await fixture(5, 1);
  const as = (sql: string) => prisma.$transaction(async tx => {
    // Undo the read-only default so that this proves the privileges themselves.
    await tx.$executeRawUnsafe('SET LOCAL transaction_read_only = off');
    await tx.$executeRawUnsafe(`SET LOCAL ROLE "${role}"`);
    return tx.$queryRawUnsafe(sql);
  });
  try {
    await prisma.$executeRaw`REVOKE CREATE ON SCHEMA public FROM PUBLIC`;
    for (const sql of statements) await prisma.$executeRawUnsafe(sql);
    const [flags] = await prisma.$queryRaw<Array<{ admin: boolean; settings: string[] }>>`
      SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls AS admin, rolconfig AS settings FROM pg_roles WHERE rolname = ${role}`;
    assert.equal(flags.admin, false); assert.ok(flags.settings.includes('default_transaction_read_only=on'));
    await assertDataOnlyRole(prisma, role);

    const readable = await prisma.$queryRaw<Array<{ table: string; column: string }>>`
      SELECT c.relname::text AS "table", a.attname::text AS "column" FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
        AND has_column_privilege(${role}, c.oid, a.attnum, 'SELECT')`;
    const actual = new Map<string, string[]>();
    for (const r of readable) actual.set(r.table, [...(actual.get(r.table) ?? []), r.column].sort());
    assert.equal(models.size, 8);
    assert.deepEqual(new Map([...actual].sort()), new Map([...models].sort()), 'grants and inspection.prisma agree exactly');
    assert.ok(!readable.some(r => /password|hash|token|otp|^code/i.test(r.column)), 'no authentication secret is readable');
    const [writes] = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*) FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'S', 'v', 'm')
        AND has_table_privilege(${role}, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')`;
    assert.equal(writes.count, 0n);

    assert.equal((await as(`SELECT id, email FROM "User" WHERE id = '${f.artist.id}'`) as unknown[]).length, 1);
    for (const sql of ['SELECT password FROM "User"', 'SELECT * FROM "User"', 'SELECT * FROM "Session"', 'SELECT * FROM "SignupChallenge"', 'SELECT * FROM "AuthThrottle"', 'SELECT * FROM "PasswordResetToken"', 'SELECT * FROM "VerificationCode"',
      'SELECT * FROM _prisma_migrations', `INSERT INTO "Location" (id, name, "maxCapacity", "updatedAt") VALUES ('x', 'x', 1, now())`,
      `UPDATE "User" SET role = 'ADMIN'`, 'DELETE FROM "Ticket"', 'TRUNCATE "Event"', 'CREATE TABLE intruder (id int)', 'ALTER TABLE "Event" ADD COLUMN x int',
      'DROP TABLE "Event"', 'CREATE ROLE intruder']) await assert.rejects(as(sql), /permission denied|must be owner/, sql);
    // A grant without grant option is a warning, not an error, so check that it had no effect.
    await as('GRANT SELECT ON "Event" TO PUBLIC').catch(() => undefined);
    const [pub] = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM information_schema.role_table_grants WHERE grantee = 'PUBLIC' AND table_schema = 'public'`;
    assert.equal(pub.count, 0n);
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
