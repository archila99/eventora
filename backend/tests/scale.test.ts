/** With many records, a page must stay as cheap as with few. Checks work and plans, not times, which depend on the computer. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma.js';
import { createReservation, purchaseReservation } from '../src/services/bookingService.js';
import { everyPage, make, queriesDuring, send, useApi } from './harness.js';

useApi();
type F = Awaited<ReturnType<typeof make>>;
const HOUR = 3_600_000; const EVENTS = 3000;

/** Upcoming events, one an hour, each with two sold tickets, one reserved, one refunded and one expired. */
async function fill(f: F) {
  const userId = f.attendees[0].id; const first = Math.ceil(Date.now() / HOUR + 2000) * HOUR; const at = new Date();
  const events = Array.from({ length: EVENTS }, (_, i) => { const startsAt = new Date(first + i * HOUR); return { id: `${f.prefix}_${String(i).padStart(4, '0')}`, artistId: f.artist.id, locationId: f.location.id, timeSlotId: f.slot.id, capacity: 10, date: startsAt.toISOString().slice(0, 10), startsAt, endsAt: new Date(first + (i + 0.5) * HOUR) }; });
  await prisma.event.createMany({ data: events });
  await prisma.ticket.createMany({ data: events.flatMap(e => ['SOLD', 'SOLD', 'RESERVED', 'REFUNDED', 'EXPIRED'].map(status => ({ eventId: e.id, status, ...(['SOLD', 'REFUNDED'].includes(status) && { userId, purchasedAt: at }) }))) });
  await prisma.reservation.createMany({ data: events.map(e => ({ eventId: e.id, userId: f.artist.id, quantity: 1, status: 'EXPIRED', expiresAt: at })) });
  await prisma.auditLog.createMany({ data: events.flatMap((e, i) => [0, 1].map(n => ({ userId, action: 'TEST', entityType: 'Test', entityId: e.id, createdAt: new Date(at.getTime() - (2 * i + n) * 1000) }))) });
  await prisma.$executeRaw`ANALYZE`;
  return events;
}

test('one page of 3,000 events takes as many queries as a small one, and counts tickets only for itself', async () => {
  const f = await make(10, 1); const events = await fill(f);
  for (const [who, path] of [[null, '/events'], [f.admin, '/admin/events'], [f.artist, '/events/my/requests']] as const) {
    const costs = [];
    for (const limit of [1, 100]) {
      const queries = await queriesDuring(async () => { const { body } = await send(who, 'GET', `${path}?limit=${limit}`); assert.equal(body.items.length, limit); });
      const counts = queries.filter(q => q.model === 'Ticket'); assert.equal(counts.length, 1, path); assert.equal(counts[0].args.where.eventId.in.length, limit);
      costs.push(queries.map(q => `${q.model}.${q.action}`));
    }
    assert.deepEqual(costs[0], costs[1], `${path} makes no query per event`);
  }
  const all = await everyPage(null, '/events?limit=100'); assert.equal(all.length, EVENTS + 1);
  assert.deepEqual(all.map(e => e.id).filter(id => id !== f.event.id), events.map(e => e.id)); assert.ok(all.every(e => e.id === f.event.id || (e.taken === 3 && e.available === 7)));
  for (const path of ['/admin/reservations', '/admin/purchases', '/admin/audit']) assert.equal((await send(f.admin, 'GET', path)).body.items.length, 50, path);
});

test('PostgreSQL reads one page from an index instead of the whole table', async () => {
  const f = await make(10, 1); await fill(f);
  type Plan = { 'Node Type': string; 'Index Name'?: string; Plans?: Plan[] };
  const nodes = (plan: Plan): Plan[] => [plan, ...(plan.Plans ?? []).flatMap(nodes)];
  const uses = async (index: string, sql: string) => {
    await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe(`PREPARE page ${sql}`); const page = `EXECUTE page('${f.prefix}', now()::timestamp, 25)`;
      // As the application does: after five runs PostgreSQL may settle for one plan for all values.
      for (let i = 0; i < 10; i++) await tx.$queryRawUnsafe(page);
      const [row] = await tx.$queryRawUnsafe<Array<{ 'QUERY PLAN': [{ Plan: Plan }] }>>(`EXPLAIN (FORMAT JSON) ${page}`); await tx.$executeRawUnsafe('DEALLOCATE page');
      const plan = nodes(row['QUERY PLAN'][0].Plan); assert.ok(plan.some(n => n['Index Name'] === index), JSON.stringify(plan.map(n => [n['Node Type'], n['Index Name']]))); assert.ok(!plan.some(n => n['Node Type'] === 'Seq Scan'));
    });
  };
  await uses('Event_startsAt_id_idx', `(text, timestamp, int) AS SELECT id FROM "Event" WHERE status <> $1 AND "startsAt" > $2 AND "hiddenAt" IS NULL AND "accountRestrictedAt" IS NULL ORDER BY "startsAt", id LIMIT $3`);
  await uses('Reservation_userId_createdAt_idx', `(text, timestamp, int) AS SELECT id FROM "Reservation" WHERE "userId" = $1 AND "createdAt" <= $2 ORDER BY "createdAt" DESC, id DESC LIMIT $3`);
  await uses('AuditLog_createdAt_idx', `(text, timestamp, int) AS SELECT id FROM "AuditLog" WHERE action <> $1 AND "createdAt" <= $2 ORDER BY "createdAt" DESC, id DESC LIMIT $3`);
});

test('pages stay correct while tickets are sold, and browsing never lets an event be overbooked', async () => {
  const f = await make(5, 8); const others = await Promise.all([make(3, 0), make(3, 0)]); let buying = true; let reads = 0;
  const browse = async () => { while (buying) { const all = await everyPage(null, '/events?limit=1'); reads++; assert.equal(all.length, 3); for (const e of all) assert.ok(e.taken <= e.capacity && e.available === e.capacity - e.taken && e.available >= 0, JSON.stringify(e)); } };
  const buy = async () => { try { return (await Promise.all(f.attendees.map(async who => { try { return await purchaseReservation((await createReservation(f.event.id, who.id, 1)).id, who.id); } catch { return null; } }))).filter(Boolean).length; } finally { buying = false; } };
  const [sold] = await Promise.all([buy(), browse(), browse(), browse()]);
  assert.equal(sold, 5); assert.ok(reads > 0);
  const { items } = (await send(null, 'GET', '/events')).body; assert.deepEqual(items.map((e: any) => [e.id, e.available]).sort(), [[f.event.id, 0], ...others.map(o => [o.event.id, 3])].sort());
  assert.equal(await prisma.ticket.count({ where: { eventId: f.event.id, status: 'SOLD' } }), 5); assert.equal(await prisma.auditLog.count({ where: { action: 'PURCHASE', userId: { in: f.attendees.map(a => a.id) } } }), 5);
});
