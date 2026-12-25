import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma.js';
import { createReservation, expireReservation, purchaseReservation } from '../src/services/bookingService.js';
import { auditCount, everyPage, make, overlap, send, setClock, useApi, withFailingAudit } from './harness.js';

useApi();
type F = Awaited<ReturnType<typeof make>>;
const reason = 'The singer is ill';
const cancel = (f: F, who: { id: string } = f.artist, id = f.event.id) =>
  send(who, 'POST', who === f.admin ? `/admin/events/${id}/cancel` : `/events/${id}/cancel`, { reason });
const buy = async (f: F, i: number, quantity = 1) => { const r = await createReservation(f.event.id, f.attendees[i].id, quantity); await purchaseReservation(r.id, f.attendees[i].id); return r; };
const states = async (f: F) => (await prisma.ticket.findMany({ where: { eventId: f.event.id }, orderBy: { status: 'asc' } })).map(t => t.status);
const event = (f: F) => prisma.event.findUniqueOrThrow({ where: { id: f.event.id } });
const post = (f: F, date = f.event.date) => ({ locationId: f.location.id, timeSlotId: f.slot.id, date, capacity: 5, imageUrl: '/images/city-1.jpg' });

test('cancelling keeps every record, refunds sales once and frees the venue', async () => {
  for (const by of ['artist', 'admin'] as const) {
    const f = await make(10, 4); const actor = by === 'artist' ? f.artist : f.admin;
    const sold = await buy(f, 0, 2); const held = await createReservation(f.event.id, f.attendees[1].id, 1);
    const late = await createReservation(f.event.id, f.attendees[2].id, 1);
    await prisma.reservation.update({ where: { id: late.id }, data: { expiresAt: new Date(0) } });
    const early = (await buy(f, 3)).id; const [refunded] = await prisma.ticket.findMany({ where: { reservationId: early } });
    await send(f.admin, 'POST', `/admin/tickets/${refunded.id}/refund`);
    await send(f.attendees[0], 'POST', `/events/${f.event.id}/comments`, { content: 'See you there' });

    const replies = await Promise.all([cancel(f, actor), cancel(f, actor), cancel(f, actor)]);
    assert.deepEqual(replies.map(r => r.status).sort(), [200, 409, 409]);
    assert.deepEqual(replies.find(r => r.status === 200)!.body, { message: 'Event cancelled', reservationsReleased: 1, ticketsReleased: 1, ticketsRefunded: 2 });
    const row = await event(f);
    assert.deepEqual([row.status, row.cancelledById, row.cancellationReason], ['CANCELLED', actor.id, reason]); assert.ok(row.cancelledAt);
    assert.deepEqual(await states(f), ['CANCELLED', 'EXPIRED', 'REFUNDED', 'REFUNDED', 'REFUNDED']);
    const statusOf = async (id: string) => { const r = await prisma.reservation.findUniqueOrThrow({ where: { id } }); return [r.status, r.cancellationReason]; };
    assert.deepEqual([await statusOf(sold.id), await statusOf(held.id), await statusOf(late.id)], [['CONVERTED', null], ['CANCELLED', 'EVENT_CANCELLED'], ['EXPIRED', null]]);
    const refunds = await prisma.ticket.findMany({ where: { eventId: f.event.id, status: 'REFUNDED' } });
    assert.ok(refunds.every(t => t.userId && t.purchasedAt && t.refundedAt));
    assert.deepEqual(refunds.map(t => t.refundReason).sort(), ['ADMIN_REFUND', 'EVENT_CANCELLED', 'EVENT_CANCELLED'], 'the earlier refund is untouched');
    assert.equal(await auditCount('EVENT_CANCELLED', f.event.id), 1);
    assert.equal(await prisma.eventComment.count({ where: { eventId: f.event.id } }), 1);
    // The place is free again, and the old event stays cancelled.
    assert.equal((await send(f.artist, 'POST', '/events', post(f))).status, 201);
    await assert.rejects(prisma.event.update({ where: { id: f.event.id }, data: { status: 'APPROVED', cancelledAt: null, cancelledById: null, cancellationReason: null } }), /Event_venue_free/);
  }
});

test('customers keep seeing what happened to their bookings', async () => {
  const f = await make(); await buy(f, 0); await createReservation(f.event.id, f.attendees[1].id, 1); await cancel(f);
  const [ticket] = (await send(f.attendees[0], 'GET', '/tickets/my')).body.items;
  assert.deepEqual([ticket.status, ticket.refundReason, ticket.event.status, ticket.event.cancellationReason], ['REFUNDED', 'EVENT_CANCELLED', 'CANCELLED', reason]);
  const [hold] = (await send(f.attendees[1], 'GET', '/reservations/my')).body.items;
  assert.deepEqual([hold.status, hold.cancellationReason, hold.event.cancellationReason], ['CANCELLED', 'EVENT_CANCELLED', reason]);
  const page = (await send(null, 'GET', `/events/${f.event.id}`)).body;
  assert.deepEqual([page.status, page.bookingOpen], ['CANCELLED', false]);
  assert.ok(!JSON.stringify(page).includes(reason), 'the reason is for the people involved');
  assert.ok(!(await everyPage(null, '/events')).some(e => e.id === f.event.id));
});

test('only the owner or an administrator can cancel, with a reason, before the start', async () => {
  const f = await make(); const rival = await make(); const path = `/events/${f.event.id}/cancel`;
  for (const [who, status] of [[null, 401], [f.attendees[0], 403], [rival.artist, 403], [f.admin, 403]] as const) assert.equal((await send(who, 'POST', path, { reason })).status, status);
  for (const body of [undefined, {}, { reason: '' }, { reason: '  ab  ' }, { reason: 'x'.repeat(501) }]) assert.equal((await send(f.artist, 'POST', path, body)).status, 400);
  setClock(f.event.startsAt);
  assert.equal((await cancel(f)).status, 409); assert.equal((await cancel(f, f.admin)).status, 409);
  setClock(new Date(f.event.startsAt.getTime() - 1));
  assert.equal((await cancel(f)).status, 200);
});

test('cancellation against booking gives one of the two valid results, in either order', async () => {
  let f = await make(); let held = await createReservation(f.event.id, f.attendees[0].id, 2);
  const purchase = () => send(f.attendees[0], 'POST', `/tickets/purchase/${held.id}`);
  const reserve = () => send(f.attendees[0], 'POST', '/reservations', { eventId: f.event.id, quantity: 1 });
  assert.deepEqual((await overlap(purchase, () => cancel(f))).map(r => r.status), [200, 200]); assert.deepEqual(await states(f), ['REFUNDED', 'REFUNDED']);
  f = await make(); held = await createReservation(f.event.id, f.attendees[0].id, 2);
  assert.deepEqual((await overlap(() => cancel(f), purchase)).map(r => r.status), [200, 409]); assert.deepEqual(await states(f), ['CANCELLED', 'CANCELLED']);
  f = await make();
  assert.deepEqual((await overlap(reserve, () => cancel(f))).map(r => r.status), [201, 200]); assert.deepEqual(await states(f), ['CANCELLED']);
  f = await make();
  assert.deepEqual((await overlap(() => cancel(f), reserve)).map(r => r.status), [200, 409]); assert.deepEqual(await states(f), []);
  // A hold that has just run out, with the expiry job arriving at the same moment.
  for (const order of ['job', 'cancel'] as const) {
    f = await make(); held = await createReservation(f.event.id, f.attendees[0].id, 1);
    await prisma.reservation.update({ where: { id: held.id }, data: { expiresAt: new Date(0) } });
    const job = () => expireReservation(held.id, f.event.id);
    if (order === 'job') await overlap(job, () => cancel(f)); else await overlap(() => cancel(f), job);
    assert.deepEqual(await states(f), ['EXPIRED']); assert.equal(await auditCount('RESERVATION_EXPIRED', held.id), 1);
  }
});

test('a failed cancellation changes nothing', async () => {
  const f = await make(); await buy(f, 0); await createReservation(f.event.id, f.attendees[1].id, 1);
  await withFailingAudit(async () => assert.equal((await cancel(f)).status, 500), 'EVENT_CANCELLED');
  assert.equal((await event(f)).status, 'APPROVED'); assert.deepEqual(await states(f), ['RESERVED', 'SOLD']);
  assert.equal(await prisma.reservation.count({ where: { eventId: f.event.id, status: 'ACTIVE' } }), 1);
});

test('booking stops at the exact start, also for tickets reserved before it', async () => {
  const f = await make(10, 3); const before = new Date(f.event.startsAt.getTime() - 60_000);
  const reserve = (i: number) => send(f.attendees[i], 'POST', '/reservations', { eventId: f.event.id, quantity: 1 });
  setClock(before); const a = await reserve(0); const b = await reserve(1);
  assert.equal(a.body.expiresAt, f.event.startsAt.toISOString(), 'a hold never outlasts the start');
  setClock(new Date(f.event.startsAt.getTime() - 1));
  assert.equal((await send(f.attendees[0], 'POST', `/tickets/purchase/${a.body.id}`)).status, 200);
  setClock(f.event.startsAt);
  const late = await send(f.attendees[1], 'POST', `/tickets/purchase/${b.body.id}`);
  assert.equal(late.status, 409); assert.match(late.body.error, /Booking closed/);
  assert.equal((await reserve(2)).status, 409);
  assert.deepEqual(await states(f), ['RESERVED', 'SOLD']);
});

test('artists edit the text and image of their own events, and nothing else', async () => {
  const f = await make(); const rival = await make(); const path = `/events/${f.event.id}`;
  const edit = (who: { id: string } | null, body: object) => send(who, 'PATCH', path, body);
  const edited = await edit(f.artist, { title: ' New title ', description: 'Text', imageUrl: '/images/city-2.jpg' });
  assert.deepEqual([edited.status, edited.body.title, edited.body.imageUrl], [200, 'New title', '/images/city-2.jpg']);
  const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'EVENT_EDITED', entityId: f.event.id } });
  assert.deepEqual(JSON.parse(log.details!).title, { from: null, to: 'New title' });
  assert.equal((await edit(f.artist, { title: 'New title' })).status, 200); assert.equal(await auditCount('EVENT_EDITED', f.event.id), 1, 'no change, no record');
  for (const [who, status] of [[null, 401], [f.attendees[0], 403], [rival.artist, 403], [f.admin, 403]] as const) assert.equal((await edit(who, { title: 'x' })).status, status);
  for (const body of [{ date: '2030-01-01' }, { locationId: rival.location.id }, { timeSlotId: rival.slot.id }, { capacity: 1 }, { status: 'CANCELLED' }, { artistId: rival.artist.id },
    { title: 'x'.repeat(101) }, { description: 'x'.repeat(2001) }, { imageUrl: 'https://example.com/x.png' }]) assert.equal((await edit(f.artist, body)).status, 400, JSON.stringify(body));
  setClock(f.event.startsAt); assert.equal((await edit(f.artist, { title: 'Late' })).status, 409); setClock(undefined);
  await cancel(f); assert.equal((await edit(f.artist, { title: 'Late' })).status, 409);
  assert.equal((await event(f)).title, 'New title');
});

test('an artist sees every own event with totals, but no customers', async () => {
  const f = await make(10, 3); await make(); await buy(f, 0, 2); await createReservation(f.event.id, f.attendees[1].id, 1);
  const [mine, ...others] = (await send(f.artist, 'GET', '/events/my/requests')).body.items;
  assert.deepEqual([others.length, mine.tickets, mine.available], [0, { reserved: 1, sold: 2, refunded: 0 }, 7]);
  assert.ok(!f.attendees.some(a => JSON.stringify(mine).includes(a.id) || JSON.stringify(mine).includes(a.email)));
  await cancel(f, f.admin);
  const [after] = (await send(f.artist, 'GET', '/events/my/requests')).body.items;
  assert.deepEqual([after.status, after.cancellationReason, after.cancelledByAdmin, after.tickets.refunded], ['CANCELLED', reason, true, 2]);
});
