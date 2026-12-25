import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { eventTimes } from '../src/lib/eventTime.js';
import { prisma } from '../src/lib/prisma.js';
import { hashSessionToken } from '../src/services/sessionService.js';

/** The default FRONTEND_URL. Changes sent from any other origin are refused. */
export const ORIGIN = 'http://localhost:5173';

/** Signs a fixture user in without a password. The session is deleted with its user. */
export async function sessionCookie(userId: string) {
  const token = randomBytes(32).toString('base64url');
  await prisma.session.create({ data: { userId, tokenHash: hashSessionToken(token) } });
  return `eventora_session=${token}`;
}

/** A date this many days from now, so that no test depends on the current year. */
export const dateIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

export function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}

export async function verifyDatabase() {
  const expected = process.env.EVENTORA_TEST_DATABASE_VERIFIED;
  assert.match(expected || '', /^eventora_test_[a-z0-9_]+$/);
  assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
  for (const name of ['RESEND_API_KEY', 'MIGRATION_DATABASE_URL']) assert.ok(!process.env[name], `${name} from backend/.env must not reach the tests`);
  const [row] = await prisma.$queryRaw<Array<{ name: string; purpose: string; schema: string }>>`
    SELECT current_database() AS name, current_schema() AS schema, shobj_description(oid, 'pg_database') AS purpose
    FROM pg_database WHERE datname = current_database()`;
  assert.equal(row.name, expected);
  assert.equal(row.schema, 'public');
  assert.equal(row.purpose, 'eventora isolated integration tests');
}

export async function fixture(capacity: number, users = 2) {
  const prefix = `test_${randomUUID()}`;
  const artist = await prisma.user.create({ data: {
    email: `${prefix}_artist@example.invalid`, name: prefix, role: 'ARTIST', password: 'unused', emailVerifiedAt: new Date(),
  } });
  const attendees = [];
  for (let i = 0; i < users; i++) attendees.push(await prisma.user.create({ data: {
    email: `${prefix}_${i}@example.invalid`, name: prefix, role: 'USER', password: 'unused', emailVerifiedAt: new Date(),
  } }));
  const admin = await prisma.user.create({ data: {
    email: `${prefix}_admin@example.invalid`, name: prefix, role: 'ADMIN', password: 'unused', emailVerifiedAt: new Date(),
  } });
  const location = await prisma.location.create({ data: { name: prefix, maxCapacity: 100 } });
  const slot = await prisma.timeSlot.create({ data: { name: prefix, startTime: '13:00', endTime: '17:00' } });
  const date = dateIn(60);
  const event = await prisma.event.create({ data: {
    artistId: artist.id, locationId: location.id, timeSlotId: slot.id, date, ...eventTimes(date, slot.startTime, slot.endTime), capacity,
  } });
  /** A date on which nothing in this fixture happens yet. */
  const freeDate = (n: number) => dateIn(60 + n);
  return { prefix, artist, attendees, admin, location, slot, event, freeDate };
}

/** Removes fixtures. Those whose people booked or commented on each other's events must go together. */
export async function cleanup(...list: Array<Awaited<ReturnType<typeof fixture>>>) {
  if (!list.length) return;
  await verifyDatabase();
  const userIds = list.flatMap(f => [f.artist, f.admin, ...f.attendees]).map(u => u.id);
  const [locationIds, slotIds] = [list.map(f => f.location.id), list.map(f => f.slot.id)];
  // Includes events the fixture's users published through the API.
  const eventIds = [...list.map(f => f.event.id), ...(await prisma.event.findMany({ where: { OR: [{ artistId: { in: userIds } }, { locationId: { in: locationIds } }] }, select: { id: true } })).map(e => e.id)];
  const eventId = { in: eventIds };
  // Every delete is scoped to UUID-owned fixtures; never truncate/reset/drop.
  await prisma.$transaction(async tx => {
    await tx.auditLog.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { entityId: { in: [...eventIds, ...userIds] } }] } });
    await tx.verificationCode.deleteMany({ where: { userId: { in: userIds } } });
    await tx.ticket.deleteMany({ where: { eventId } });
    await tx.reservation.deleteMany({ where: { eventId } });
    // Replies refer to their parents, and the database refuses to delete a comment that has any.
    while ((await tx.eventComment.deleteMany({ where: { eventId, replies: { none: {} } } })).count);
    await tx.event.deleteMany({ where: { id: eventId } });
    await tx.location.deleteMany({ where: { id: { in: locationIds } } });
    await tx.timeSlot.deleteMany({ where: { id: { in: slotIds } } });
    await tx.user.deleteMany({ where: { id: { in: userIds } } });
  });
}
