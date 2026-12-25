import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { createApp } from '../src/app.js';
import { bookingTransaction, databaseBusy } from '../src/lib/bookingTransaction.js';
import { createReservation, purchaseReservation, expireReservation, changeEventCapacity } from '../src/services/bookingService.js';
import { expireReservations } from '../src/jobs/expireReservations.js';
import { cleanup, deferred, fixture, ORIGIN, sessionCookie, verifyDatabase } from './helpers.js';

let server: Server;
let base: string;
const owned: Awaited<ReturnType<typeof fixture>>[] = [];
type Next = (params: Prisma.MiddlewareParams) => Promise<unknown>;
let hook: ((params: Prisma.MiddlewareParams, next: Next) => Promise<unknown>) | undefined;
prisma.$use((params, next) => hook ? hook(params, next) : next(params));

before(async () => {
  await verifyDatabase();
  server = createApp({ uploadsDir: '/private/tmp/eventora-test-no-uploads' }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}/api`;
});
after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
  await prisma.$disconnect();
});

async function make(capacity: number, users = 2) {
  const f = await fixture(capacity, users); owned.push(f); return f;
}
const cookies = new Map<string, Promise<string>>();
const cookieFor = (userId: string) => cookies.get(userId) ?? cookies.set(userId, sessionCookie(userId)).get(userId)!;
async function request(user: { id: string; email: string; role: string }, path: string, body?: unknown, method = 'POST') {
  const response = await fetch(base + path, {
    method, headers: { origin: ORIGIN, cookie: await cookieFor(user.id), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  return { status: response.status, body: await response.json() as Record<string, any> };
}
function reserve(f: Awaited<ReturnType<typeof fixture>>, index: number, quantity = 1) {
  return request(f.attendees[index], '/reservations', { eventId: f.event.id, quantity });
}
async function invariant(f: Awaited<ReturnType<typeof fixture>>) {
  const event = await prisma.event.findUnique({ where: { id: f.event.id } });
  if (!event) return;
  const tickets = await prisma.ticket.findMany({ where: { eventId: event.id } });
  assert.ok(tickets.filter(t => ['RESERVED', 'SOLD'].includes(t.status)).length <= event.capacity, 'occupied <= capacity');
  const reservations = await prisma.reservation.findMany({ where: { eventId: event.id } });
  for (const r of reservations) {
    const associated = tickets.filter(t => t.reservationId === r.id);
    assert.equal(associated.length, r.quantity);
    const allowed = r.status === 'ACTIVE' ? ['RESERVED'] : r.status === 'EXPIRED' ? ['EXPIRED'] : r.status === 'CANCELLED' ? ['CANCELLED'] : ['SOLD', 'REFUNDED'];
    assert.ok(associated.every(t => allowed.includes(t.status)), `ticket states agree with ${r.status}`);
    if (r.status === 'CONVERTED') assert.ok(associated.every(t => t.userId === r.userId && t.purchasedAt !== null));
    const logs = await prisma.auditLog.findMany({ where: { entityId: r.id } });
    assert.equal(logs.filter(l => l.action === 'RESERVATION_CREATED').length, 1);
    assert.equal(logs.filter(l => l.action === 'PURCHASE').length, r.status === 'CONVERTED' ? 1 : 0);
    assert.equal(logs.filter(l => l.action === 'RESERVATION_EXPIRED').length, r.status === 'EXPIRED' ? 1 : 0);
  }
  for (const user of f.attendees) {
    const total = tickets.filter(t => ['RESERVED', 'SOLD'].includes(t.status) && (t.userId === user.id || reservations.find(r => r.id === t.reservationId)?.userId === user.id));
    assert.ok(total.length <= 2, 'per-user ticket limit');
    assert.ok(reservations.filter(r => r.userId === user.id && r.status === 'ACTIVE').length <= 1);
  }
}
afterEach(async () => {
  hook = undefined;
  const failures: unknown[] = [];
  for (const f of owned.splice(0)) {
    try { await invariant(f); } catch (error) { failures.push(error); }
    try { await cleanup(f); } catch (error) { failures.push(error); }
  }
  if (failures.length) throw new AggregateError(failures, 'Invariant or fixture cleanup failed');
});

// Middleware coordination is test-only. Production services have no delay/failure hooks.
function pauseFirstEventLock() {
  const entered = deferred(); const release = deferred(); const contended = deferred(); let first = true; let attempts = 0;
  hook = async (params, next) => {
    const eventLock = params.action === 'queryRaw' && JSON.stringify(params.args).includes('SELECT id, capacity, status');
    if (eventLock && ++attempts === 2) contended.resolve();
    const result = await next(params);
    if (first && eventLock) {
      first = false; entered.resolve(); await release.promise;
    }
    return result;
  };
  return { entered: entered.promise, contended: contended.promise, release: () => release.resolve() };
}

test('A: repeated last-ticket competition: exactly one allocation', { timeout: 60000 }, async t => {
  const iterations = Number(process.env.CONCURRENCY_ITERATIONS || 20);
  assert.ok(Number.isInteger(iterations) && iterations >= 1 && iterations <= 100);
  for (let i = 0; i < iterations; i++) {
    const f = await make(1);
    const responses = await Promise.all([reserve(f, 0), reserve(f, 1)]);
    assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
    assert.equal(await prisma.ticket.count({ where: { eventId: f.event.id } }), 1);
    await invariant(f);
  }
  t.diagnostic(`${iterations} iterations; each final state: capacity=1, reserved=1, active reservations=1`);
});

test('B: 30+ attendees compete at concurrency 10, 30 and 50', { timeout: 60000 }, async t => {
  for (const concurrency of [10, 30, 50]) {
    for (let round = 0; round < 2; round++) {
      const count = Math.max(30, concurrency); const f = await make(10, count);
      const responses = [];
      for (let offset = 0; offset < count; offset += concurrency) {
        responses.push(...await Promise.all(f.attendees.slice(offset, offset + concurrency).map((_, i) => reserve(f, offset + i))));
      }
      assert.equal(responses.filter(r => r.status === 201).length, 10);
      assert.ok(responses.every(r => [201, 409].includes(r.status)));
      assert.equal(await prisma.ticket.count({ where: { eventId: f.event.id, status: 'RESERVED' } }), 10);
      await invariant(f);
    }
  }
  t.diagnostic('6 rounds; 220 requests; each final state: capacity=10, reserved=10, availability=0');
});

test('C: duplicate requests and sold tickets preserve per-user limits', async t => {
  for (let round = 0; round < 5; round++) {
    const f = await make(10);
    const results = await Promise.all(Array.from({ length: 10 }, () => reserve(f, 0, 2)));
    assert.equal(results.filter(r => r.status === 201).length, 1);
    assert.ok(results.every(r => [201, 409].includes(r.status)));
    const id = results.find(r => r.status === 201)!.body.id;
    assert.equal((await request(f.attendees[0], `/tickets/purchase/${id}`, {})).status, 200);
    assert.equal((await reserve(f, 0)).status, 409);
    await invariant(f);
  }
  t.diagnostic('5 rounds of 10 duplicates; final per user: 1 converted reservation, 2 sold tickets');
});

test('D: purchase-first and expiry-first ordering, duplicates, deadline after lock wait', { timeout: 30000 }, async t => {
  for (const order of ['purchase', 'expiry'] as const) {
    for (let round = 0; round < 5; round++) {
      const f = await make(1); const r = await createReservation(f.event.id, f.attendees[0].id, 1);
      const control = pauseFirstEventLock();
      const first = order === 'purchase'
        ? purchaseReservation(r.id, f.attendees[0].id)
        : expireReservation(r.id, f.event.id);
      // Attach rejection handling immediately; an expected rejection must not be unhandled.
      const firstOutcome = Promise.allSettled([first]);
      await control.entered;
      if (order === 'expiry') await prisma.reservation.update({ where: { id: r.id }, data: { expiresAt: new Date(0) } });
      const second = order === 'purchase' ? expireReservation(r.id, f.event.id) : purchaseReservation(r.id, f.attendees[0].id);
      const secondOutcome = Promise.allSettled([second]);
      await control.contended;
      control.release();
      await Promise.all([firstOutcome, secondOutcome]); hook = undefined;
      const row = await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } });
      assert.equal(row.status, order === 'purchase' ? 'CONVERTED' : 'EXPIRED');
      // Bought tickets are returned again instead of being sold twice; expired ones can't be bought.
      const repeated = await request(f.attendees[0], `/tickets/purchase/${r.id}`, {});
      assert.equal(repeated.status, order === 'purchase' ? 200 : 409); if (order === 'purchase') assert.deepEqual(repeated.body.tickets.map((t: any) => [t.reservationId, t.status]), [[r.id, 'SOLD']]);
      await invariant(f);
    }
  }
  // Purchase starts while valid, but lock acquisition occurs after its deadline.
  const f = await make(1); const r = await createReservation(f.event.id, f.attendees[0].id, 1);
  const holding = deferred(); const release = deferred(); const attempted = deferred();
  const holder = prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${f.event.id} FOR UPDATE`;
    holding.resolve(); await release.promise;
    await tx.reservation.update({ where: { id: r.id }, data: { expiresAt: new Date(0) } });
  });
  await holding.promise;
  hook = async (params, next) => {
    if (params.action === 'queryRaw' && JSON.stringify(params.args).includes('SELECT id, capacity, status')) attempted.resolve();
    return next(params);
  };
  const purchase = request(f.attendees[0], `/tickets/purchase/${r.id}`, {});
  await attempted.promise; release.resolve(); await holder;
  assert.equal((await purchase).status, 409); hook = undefined;
  assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).status, 'EXPIRED');
  t.diagnostic('10 ordered races + 1 deadline crossing; final tickets agree with CONVERTED/SOLD or EXPIRED/EXPIRED');
});

test('E: capacity reduction versus reservation, both lock orders', { timeout: 30000 }, async t => {
  for (const order of ['capacity', 'reservation'] as const) {
    for (let round = 0; round < 5; round++) {
      const f = await make(10, 5);
      for (let i = 0; i < 4; i++) await createReservation(f.event.id, f.attendees[i].id, 2);
      const control = pauseFirstEventLock();
      const capacity = () => request(f.admin, `/admin/events/${f.event.id}/capacity`, { capacity: 8 }, 'PATCH');
      const first = order === 'capacity' ? capacity() : reserve(f, 4, 2);
      await control.entered;
      const second = order === 'capacity' ? reserve(f, 4, 2) : capacity();
      await control.contended;
      control.release(); const [a, b] = await Promise.all([first, second]); hook = undefined;
      assert.equal(a.status, order === 'capacity' ? 200 : 201);
      assert.equal(b.status, 409);
      const event = await prisma.event.findUniqueOrThrow({ where: { id: f.event.id } });
      assert.equal(event.capacity, order === 'capacity' ? 8 : 10); await invariant(f);
    }
  }
  t.diagnostic('10 races; final capacity/occupied = 8/8 or 10/10, never 8/10');
});

test('F: expiry workers versus new reservation, both lock orders', async t => {
  for (const order of ['expiry', 'reservation'] as const) {
    for (let round = 0; round < 5; round++) {
      const f = await make(1); const old = await createReservation(f.event.id, f.attendees[0].id, 1);
      await prisma.reservation.update({ where: { id: old.id }, data: { expiresAt: new Date(0) } });
      const control = pauseFirstEventLock();
      const first = order === 'expiry' ? expireReservation(old.id, f.event.id) : reserve(f, 1);
      await control.entered;
      const second = order === 'expiry' ? reserve(f, 1) : expireReservation(old.id, f.event.id);
      await control.contended;
      control.release(); const outcomes = await Promise.all([first, second]); hook = undefined;
      // Whoever comes first expires the old hold, so the new customer gets the ticket in both orders.
      assert.equal((outcomes[order === 'expiry' ? 1 : 0] as { status: number }).status, 201);
      const repeated = await Promise.all([expireReservations(), expireReservations()]);
      assert.deepEqual(repeated, [0, 0]);
      if (order === 'reservation') { const again = await reserve(f, 1); assert.equal(again.status, 409); assert.equal(again.body.code, 'RESERVATION_EXISTS'); }
      assert.equal(await prisma.ticket.count({ where: { eventId: f.event.id, status: 'RESERVED' } }), 1);
      await invariant(f);
    }
  }
  t.diagnostic('10 races; old ticket expired, exactly one new reserved ticket; duplicate workers no-op');
});

test('concurrent expiry scans process the same candidate exactly once and retry failed candidates', async () => {
  const f = await make(1); const r = await createReservation(f.event.id, f.attendees[0].id, 1);
  await prisma.reservation.update({ where: { id: r.id }, data: { expiresAt: new Date(0) } });
  hook = async (params, next) => {
    if (params.model === 'AuditLog' && params.action === 'create') throw new Error('CONTROLLED_JOB_FAILURE');
    return next(params);
  };
  assert.equal(await expireReservations(), 0); hook = undefined;
  assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).status, 'ACTIVE');
  const counts = await Promise.all([expireReservations(), expireReservations()]);
  assert.equal(counts.reduce((a, b) => a + b, 0), 1);
  assert.equal(await prisma.auditLog.count({ where: { entityId: r.id, action: 'RESERVATION_EXPIRED' } }), 1);
});

test('G: injected audit failures roll back creation, conversion, expiry and capacity', async t => {
  const f = await make(2);
  const fail = (action: string) => { hook = async (params, next) => {
    if (params.model === 'AuditLog' && params.action === 'create' && params.args.data.action === action) throw new Error('CONTROLLED_TEST_FAILURE');
    return next(params);
  }; };
  fail('RESERVATION_CREATED');
  const failed = await reserve(f, 0);
  assert.equal(failed.status, 500); assert.deepEqual(failed.body, { error: 'Internal Server Error' }); hook = undefined;
  assert.equal(await prisma.reservation.count({ where: { eventId: f.event.id } }), 0);
  assert.equal(await prisma.ticket.count({ where: { eventId: f.event.id } }), 0);
  const r = await createReservation(f.event.id, f.attendees[0].id, 1);
  fail('PURCHASE');
  assert.equal((await request(f.attendees[0], `/tickets/purchase/${r.id}`, {})).status, 500); hook = undefined;
  assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).status, 'ACTIVE');
  assert.equal(await prisma.ticket.count({ where: { reservationId: r.id, status: 'RESERVED', userId: null } }), 1);
  assert.equal(await prisma.auditLog.count({ where: { entityId: r.id, action: 'PURCHASE' } }), 0);
  fail('EVENT_CAPACITY_OVERRIDE');
  assert.equal((await request(f.admin, `/admin/events/${f.event.id}/capacity`, { capacity: 1 }, 'PATCH')).status, 500); hook = undefined;
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: f.event.id } })).capacity, 2);
  await prisma.reservation.update({ where: { id: r.id }, data: { expiresAt: new Date(0) } });
  fail('RESERVATION_EXPIRED');
  await assert.rejects(expireReservation(r.id, f.event.id), /CONTROLLED_TEST_FAILURE/); hook = undefined;
  assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).status, 'ACTIVE');
  await expireReservation(r.id, f.event.id);
  t.diagnostic('4 failure points; no partial writes or misleading audit entries; subsequent expiry succeeds');
});

test('H: bounded lock timeout, real PostgreSQL deadlock retry, transaction timeout', { timeout: 30000 }, async t => {
  const f = await make(2); const held = deferred(); const release = deferred();
  const holder = prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${f.event.id} FOR UPDATE`;
    held.resolve(); await release.promise;
  }, { timeout: 8000 });
  await held.promise;
  try {
    const response = await reserve(f, 0);
    assert.equal(response.status, 503); assert.equal(response.body.error, 'Database is busy. Please try again.');
  } finally { release.resolve(); await holder; }
  assert.equal((await reserve(f, 0)).status, 201);

  // Deliberately reverse order in TEST transactions, to exercise actual SQLSTATE 40P01/P2034.
  const other = await make(2); const left = deferred(); const right = deferred(); let attempts = 0;
  const work = (a: string, b: string, own: { resolve: () => void }, peer: { promise: Promise<void> }) => {
    let first = true;
    return bookingTransaction(async tx => {
      attempts++;
      await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${a} FOR UPDATE`;
      if (first) { first = false; own.resolve(); await peer.promise; }
      await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${b} FOR UPDATE`;
    });
  };
  await Promise.all([work(f.event.id, other.event.id, left, right), work(other.event.id, f.event.id, right, left)]);
  assert.ok(attempts >= 3 && attempts <= 4);
  const timeoutClient = new PrismaClient();
  try {
    await assert.rejects(timeoutClient.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_sleep(0.08)`;
      await tx.event.count();
    }, { timeout: 20 }), e => databaseBusy(e));
  } finally { await timeoutClient.$disconnect(); }
  t.diagnostic(`lock wait returned HTTP 503; real deadlock resolved in ${attempts} attempts; interactive timeout classified as busy`);
});

test('related writers: duplicate refunds, cancellation versus purchase, unrelated event proceeds', async t => {
  const f = await make(2); const r = await createReservation(f.event.id, f.attendees[0].id, 1);
  const sold = await purchaseReservation(r.id, f.attendees[0].id);
  const refunds = await Promise.all([0, 1].map(() => request(f.admin, `/admin/tickets/${sold[0].id}/refund`, {})));
  assert.deepEqual(refunds.map(r => r.status).sort(), [200, 409]);
  assert.equal(await prisma.auditLog.count({ where: { entityId: sold[0].id, action: 'TICKET_REFUNDED' } }), 1);
  const next = await createReservation(f.event.id, f.attendees[1].id, 1);
  const control = pauseFirstEventLock();
  const cancel = request(f.admin, `/admin/events/${f.event.id}/cancel`, { reason: 'Test cancellation' });
  await control.entered;
  const purchase = request(f.attendees[1], `/tickets/purchase/${next.id}`, {});
  // No global mutex: a different event can complete while this event is locked.
  const independent = await make(1);
  assert.equal((await reserve(independent, 0)).status, 201);
  control.release();
  assert.equal((await cancel).status, 200); assert.equal((await purchase).status, 409); hook = undefined;
  assert.deepEqual((await prisma.ticket.findMany({ where: { eventId: f.event.id } })).map(t => t.status).sort(), ['CANCELLED', 'REFUNDED']);
  t.diagnostic('one refund/audit, cancellation ends bookings atomically and keeps them, unrelated event remains independent');
});

test('database guards reject invalid quantities, ownerless sold tickets and duplicate active reservations', async () => {
  const f = await make(2); const r = await createReservation(f.event.id, f.attendees[0].id, 1);
  await assert.rejects(prisma.reservation.create({ data: { eventId: f.event.id, userId: f.attendees[0].id, quantity: 1, expiresAt: new Date() } }), { code: 'P2002' });
  await assert.rejects(prisma.reservation.update({ where: { id: r.id }, data: { quantity: 3 } }));
  await assert.rejects(prisma.ticket.updateMany({ where: { reservationId: r.id }, data: { status: 'SOLD' } }));
});

test('availability reads keep capacity and occupancy in one snapshot during writes', async () => {
  const f = await make(1); const entered = deferred(); const release = deferred(); let first = true;
  hook = async (params, next) => {
    const result = await next(params);
    if (first && params.model === 'Event' && params.action === 'findUnique') {
      first = false; entered.resolve(); await release.promise;
    }
    return result;
  };
  const read = request(f.attendees[0], `/events/${f.event.id}`, undefined, 'GET');
  await entered.promise;
  await changeEventCapacity(f.event.id, 2, f.admin.id);
  await createReservation(f.event.id, f.attendees[0].id, 2);
  release.resolve(); const result = await read; hook = undefined;
  assert.equal(result.status, 200);
  assert.equal(result.body.capacity, 1); assert.equal(result.body.taken, 0); assert.equal(result.body.available, 1);
  const current = await request(f.attendees[0], `/events/${f.event.id}`, undefined, 'GET');
  assert.equal(current.body.capacity, 2); assert.equal(current.body.taken, 2); assert.equal(current.body.available, 0);
  for (const path of ['/events', '/admin/events']) assert.equal((await request(f.admin, path, undefined, 'GET')).status, 200);
  assert.equal((await request(f.attendees[0], '/reservations/my', undefined, 'GET')).status, 200);
});

test('API preserves authentication, role, quantity and reservation ownership checks', async () => {
  const f = await make(2);
  assert.equal((await fetch(base + '/reservations', { method: 'POST', headers: { origin: ORIGIN } })).status, 401);
  assert.equal((await request(f.artist, '/reservations', { eventId: f.event.id, quantity: 1 })).status, 403);
  for (const quantity of [0, 3, 1.5]) assert.equal((await reserve(f, 0, quantity)).status, 400);
  const r = await createReservation(f.event.id, f.attendees[0].id, 1);
  assert.equal((await request(f.attendees[1], `/tickets/purchase/${r.id}`, {})).status, 404);
  assert.equal((await request(f.attendees[0], `/admin/events/${f.event.id}/capacity`, { capacity: 1 }, 'PATCH')).status, 403);
  await prisma.user.update({ where: { id: f.attendees[1].id }, data: { emailVerifiedAt: null } });
  const unverified = await reserve(f, 1);
  assert.equal(unverified.status, 403); assert.equal(unverified.body.code, 'VERIFICATION_REQUIRED');
});

test('repeating a purchase returns the same tickets, whatever happened in between, and never buys or records anything twice', async () => {
  const f = await make(5); const [buyer, other] = f.attendees; const r = await createReservation(f.event.id, buyer.id, 2);
  const buy = (who = buyer) => request(who, `/tickets/purchase/${r.id}`, {}); const ids = (reply: Awaited<ReturnType<typeof buy>>) => reply.body.tickets.map((t: any) => t.id).sort();
  const all = await Promise.all(Array.from({ length: 8 }, () => buy())); assert.ok(all.every(a => a.status === 200), JSON.stringify(all.map(a => a.body)));
  for (const reply of all) assert.deepEqual([ids(reply), reply.body.tickets[0].purchasedAt], [ids(all[0]), all[0].body.tickets[0].purchasedAt]); assert.equal(ids(all[0]).length, 2);
  assert.equal(await prisma.auditLog.count({ where: { action: 'PURCHASE', entityId: r.id } }), 1); assert.equal(await prisma.ticket.count({ where: { eventId: f.event.id } }), 2);
  const stranger = await buy(other); assert.equal(stranger.status, 404); assert.deepEqual(stranger.body, { error: 'Reservation not found or expired' });
  // The first reply got lost and the event has begun since: the purchase still counts.
  await prisma.event.update({ where: { id: f.event.id }, data: { startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + 3_600_000) } }); assert.deepEqual(ids(await buy()), ids(all[0]));
  // Refunded tickets never look valid.
  await request(f.admin, `/admin/tickets/${ids(all[0])[0]}/refund`, {}); assert.deepEqual((await buy()).body.tickets.map((t: any) => t.status).sort(), ['REFUNDED', 'SOLD']);
  await request(f.admin, `/admin/tickets/${ids(all[0])[1]}/refund`, {}); const gone = await buy(); assert.equal(gone.status, 409); assert.match(gone.body.error, /refunded/); assert.equal(gone.body.tickets, undefined);
});

test('a second reservation request describes the first one, unchanged, and only to its owner', async () => {
  const f = await make(5); const first = await reserve(f, 0, 2); assert.equal(first.status, 201);
  const again = await reserve(f, 0, 1); assert.equal(again.status, 409); assert.equal(again.body.code, 'RESERVATION_EXISTS');
  assert.deepEqual([again.body.reservation.id, again.body.reservation.quantity, again.body.reservation.expiresAt, again.body.reservation.status], [first.body.id, 2, first.body.expiresAt, 'ACTIVE']);
  assert.equal(again.body.reservation.event.id, f.event.id); assert.ok(!('hiddenAt' in again.body.reservation.event));
  assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: first.body.id } })).expiresAt.toISOString(), first.body.expiresAt);
  const other = await reserve(f, 1, 1); assert.equal(other.status, 201); assert.notEqual(other.body.id, first.body.id);
  await request(f.admin, `/admin/users/${f.attendees[1].id}/deactivate`, { reason: 'Recovery test' }, 'PATCH'); await assert.rejects(purchaseReservation(other.body.id, f.attendees[1].id), { status: 401 });
  await prisma.user.update({ where: { id: f.attendees[1].id }, data: { deletedAt: null } }); await assert.rejects(purchaseReservation(other.body.id, f.attendees[1].id), { status: 409, message: 'This reservation was cancelled' });
});

const overdue = (where: Prisma.ReservationWhereInput) => prisma.reservation.updateMany({ where, data: { expiresAt: new Date(Date.now() - 1000) } });
const available = async (f: Awaited<ReturnType<typeof make>>) => (await (await fetch(`${base}/events/${f.event.id}`)).json() as { available: number }).available;

test('holds that ran out block nobody, although the job has not run', async () => {
  const f = await make(4, 3); const [own, other] = [await createReservation(f.event.id, f.attendees[0].id, 2), await createReservation(f.event.id, f.attendees[1].id, 2)];
  assert.equal(await available(f), 0); assert.equal((await reserve(f, 2, 2)).status, 409); await overdue({ eventId: f.event.id });
  assert.equal(await available(f), 4, 'shown as free'); assert.equal((await reserve(f, 0, 2)).status, 201, 'the same customer again'); assert.equal((await reserve(f, 2, 2)).status, 201);
  assert.deepEqual((await prisma.reservation.findMany({ where: { id: { in: [own.id, other.id] } } })).map(r => r.status), ['EXPIRED', 'EXPIRED']);
  assert.equal(await available(f), 0); assert.equal((await reserve(f, 1, 1)).status, 409); assert.equal(await expireReservations(), 0);
});

test('the job catches up with everything after an interruption, and an event in use delays no other', { timeout: 30000 }, async () => {
  const [busy, many] = [await make(5, 2), await make(60, 60)];
  for (const f of [busy, many]) { for (const a of f.attendees) await createReservation(f.event.id, a.id, 1); await overdue({ eventId: f.event.id }); }
  // Told to stop, as by a restart: it ends between two steps, and what it did is complete.
  const stop = new AbortController(); hook = async (params, next) => { if (params.model === 'AuditLog') stop.abort(); return next(params); };
  const before = await expireReservations(stop.signal); hook = undefined; assert.ok(before > 0 && before < 60, String(before)); await invariant(many); await invariant(busy);
  const held = deferred(); const release = deferred();
  const holder = prisma.$transaction(async tx => { await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${busy.event.id} FOR UPDATE`; held.resolve(); await release.promise; }, { timeout: 20000 });
  await held.promise; const left = await prisma.reservation.count({ where: { eventId: busy.event.id, status: 'ACTIVE' } }); const started = Date.now();
  const during = await Promise.all([expireReservations(), expireReservations()]); assert.ok(Date.now() - started < 1900, 'did not wait for the lock');
  await invariant(many); release.resolve(); await holder;
  const after = await expireReservations(); assert.ok(after >= left); assert.equal(before + during[0] + during[1] + after, 62, 'each exactly once');
  assert.equal(await prisma.reservation.count({ where: { eventId: { in: [busy.event.id, many.event.id] }, status: 'EXPIRED' } }), 62);
});

test('one reservation that cannot be expired holds up no other', async () => {
  const f = await make(5, 3); const all: Array<{ id: string }> = []; for (const a of f.attendees) all.push(await createReservation(f.event.id, a.id, 1)); await overdue({ eventId: f.event.id });
  hook = async (params, next) => { if (params.model === 'AuditLog' && params.args.data?.entityId === all[0].id) throw new Error('CONTROLLED_JOB_FAILURE'); return next(params); };
  assert.equal(await expireReservations(), 2); hook = undefined; assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: all[0].id } })).status, 'ACTIVE'); assert.equal(await expireReservations(), 1);
});

test('a hold that runs out while its event is cancelled or its owner deactivated ends exactly once', { timeout: 20000 }, async () => {
  for (const end of ['cancel', 'deactivate'] as const) for (const order of ['expiry', 'end'] as const) {
    const f = await make(5); const r = await createReservation(f.event.id, f.attendees[0].id, 1); await overdue({ id: r.id });
    const finish = () => end === 'cancel' ? request(f.admin, `/admin/events/${f.event.id}/cancel`, { reason: 'Expiry race' }) : request(f.admin, `/admin/users/${f.attendees[0].id}/deactivate`, { reason: 'Expiry race' }, 'PATCH');
    // The first change stops just before its audit record, holding all its locks.
    const entered = deferred(); const release = deferred(); let used = false;
    hook = async (params, next) => { if (!used && params.model === 'AuditLog') { used = true; entered.resolve(); await release.promise; } return next(params); };
    const [first, second] = order === 'expiry' ? [() => expireReservation(r.id, f.event.id), finish] : [finish, () => expireReservation(r.id, f.event.id)];
    const a = first(); await entered.promise; const b = second(); await new Promise(resolve => setTimeout(resolve, 100)); release.resolve(); await Promise.all([a, b]); hook = undefined;
    assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } })).status, 'EXPIRED', `${end} ${order}`); await invariant(f);
  }
});
