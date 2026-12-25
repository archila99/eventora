import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma.js';
import { createReservation, purchaseReservation } from '../src/services/bookingService.js';
import { auditCount, make, overlap, send, useApi, withFailingAudit } from './harness.js';

useApi();
const post = (f: Awaited<ReturnType<typeof make>>, changes: object = {}) =>
  ({ locationId: f.location.id, timeSlotId: f.slot.id, date: f.freeDate(1), capacity: 5, imageUrl: '/images/city-1.jpg', ...changes });

test('a change that overlaps deactivation finishes completely before it, or is refused after it', async () => {
  for (const order of ['change first', 'deactivation first'] as const) {
    const f = await make(10, 3); const [reserver, buyer, commenter] = f.attendees;
    const held = await createReservation(f.event.id, buyer.id, 1);
    for (const [who, change, ok] of [
      [reserver, () => send(reserver, 'POST', '/reservations', { eventId: f.event.id, quantity: 1 }), 201],
      [buyer, () => send(buyer, 'POST', `/tickets/purchase/${held.id}`), 200],
      [commenter, () => send(commenter, 'POST', `/events/${f.event.id}/comments`, { content: 'hello' }), 201],
      [f.artist, () => send(f.artist, 'POST', '/events', post(f)), 201],
    ] as const) {
      const deactivate = () => send(f.admin, 'PATCH', `/admin/users/${who.id}/deactivate`);
      const replies = order === 'change first' ? await overlap(change, deactivate) : (await overlap(deactivate, change)).reverse();
      assert.deepEqual(replies.map(r => r.status), [order === 'change first' ? ok : 401, 200], `${who.role} ${order}`);
      assert.equal(await prisma.session.count({ where: { userId: who.id } }), 0);
    }
    const done = order === 'change first' ? 1 : 0;
    assert.equal(await prisma.reservation.count({ where: { userId: reserver.id } }), done);
    assert.equal(await prisma.ticket.count({ where: { userId: buyer.id, status: 'SOLD' } }), done);
    assert.equal(await prisma.eventComment.count({ where: { userId: commenter.id } }), done);
    assert.equal(await prisma.event.count({ where: { artistId: f.artist.id } }), 1 + done);
  }
});

test('publishing holds the venue: closing it waits, or the event is refused', async () => {
  const f = await make();
  const close = () => send(f.admin, 'DELETE', `/locations/${f.location.id}`);
  const publish = (day: number) => send(f.artist, 'POST', '/events', post(f, { date: f.freeDate(day) }));
  assert.deepEqual((await overlap(() => publish(1), close)).map(r => r.status), [201, 204]);
  assert.equal((await publish(2)).status, 400);
  assert.equal((await send(f.admin, 'PATCH', `/locations/${f.location.id}`, { isActive: true })).status, 200);
  assert.deepEqual((await overlap(close, () => publish(3))).map(r => r.status), [204, 400]);
});

test('simultaneous posts for one place, or by one artist, give one event and a clear answer', async () => {
  let f = await make(); let other = await make();
  for (let day = 1; day <= 20; day++) {
    // New people now and then, because one artist can't post twenty events in a day.
    if (day % 5 === 0) [f, other] = [await make(), await make()];
    const rival = day % 2 ? f.artist : other.artist; const date = f.freeDate(day);
    const replies = await Promise.all([f.artist, rival].map(a => send(a, 'POST', '/events', post(f, { date }))));
    assert.deepEqual(replies.map(r => r.status).sort(), [201, 409]);
  }
});

test('posts for one venue queue at the venue, before either has saved anything', async () => {
  // Waiting any later, at the overlap rule itself, let two posts wait for each other: a deadlock.
  const f = await make(); const other = await make(); let statement = '';
  const publish = (a: { id: string }) => () => send(a, 'POST', '/events', post(f));
  const replies = await overlap(publish(f.artist), publish(other.artist), s => { statement = s; });
  assert.deepEqual(replies.map(r => r.status), [201, 409]); assert.match(statement, /FROM "Location" WHERE .* FOR NO KEY UPDATE/);
  await overlap(() => send(f.artist, 'POST', '/events', post(f, { date: f.freeDate(2) })), () => send(f.artist, 'POST', '/events', post(f, { date: f.freeDate(2), locationId: other.location.id })), s => { statement = s; });
  assert.match(statement, /FROM "User" WHERE .* FOR NO KEY UPDATE/, 'and posts by one artist queue at the account');
});

test('nothing is saved when its audit record cannot be', async () => {
  const f = await make(); const venue = `/locations/${f.location.id}`; const slot = `/time-slots/${f.slot.id}`;
  const mine = (await send(f.attendees[0], 'POST', `/events/${f.event.id}/comments`, { content: 'kept' })).body.id;
  await withFailingAudit(async () => {
    for (const [who, method, path, body] of [
      [f.attendees[0], 'POST', `/events/${f.event.id}/comments`, { content: 'lost' }], [f.attendees[0], 'DELETE', `/events/${f.event.id}/comments/${mine}`],
      [f.artist, 'POST', '/events', post(f)], [f.admin, 'PATCH', venue, { maxCapacity: 77 }], [f.admin, 'DELETE', venue],
      [f.admin, 'POST', '/locations', { name: f.prefix, maxCapacity: 1 }], [f.admin, 'PATCH', slot, { isActive: false }], [f.admin, 'DELETE', slot],
      [f.admin, 'POST', '/time-slots', { name: f.prefix, startTime: '10:00', endTime: '11:00' }],
      [f.admin, 'PATCH', `/admin/users/${f.artist.id}/deactivate`], [f.artist, 'POST', '/auth/logout'],
    ] as const) assert.equal((await send(who, method, path, body)).status, 500, `${method} ${path}`);
  });
  assert.deepEqual((await prisma.eventComment.findMany({ where: { eventId: f.event.id } })).map(c => c.content), ['kept']);
  assert.deepEqual(await prisma.location.findMany({ where: { name: f.prefix } }), [f.location]);
  assert.deepEqual(await prisma.timeSlot.findMany({ where: { name: f.prefix } }), [f.slot]);
  assert.equal(await prisma.event.count({ where: { artistId: f.artist.id } }), 1);
  assert.equal((await send(f.artist, 'GET', '/auth/me')).status, 200, 'still signed in');
});

test('missing records and repeated requests get a clear answer, never a server error', async () => {
  const f = await make(); const [user] = f.attendees;
  for (const [who, method, path, body] of [
    [f.admin, 'PATCH', '/locations/none', { name: 'x' }], [f.admin, 'DELETE', '/locations/none'], [f.admin, 'PATCH', '/time-slots/none', { name: 'x' }],
    [f.admin, 'DELETE', '/time-slots/none'], [f.admin, 'POST', '/admin/events/none/cancel', { reason: 'No such event' }], [f.admin, 'POST', '/admin/events/none/hide', { reason: 'No such event' }], [f.admin, 'PATCH', '/admin/events/none/capacity', { capacity: 1 }],
    [f.admin, 'POST', '/admin/tickets/none/refund'], [f.admin, 'PATCH', '/admin/users/none/deactivate'], [user, 'POST', '/events/none/comments', { content: 'x' }],
    [user, 'DELETE', `/events/${f.event.id}/comments/none`], [f.admin, 'POST', '/admin/comments/none/hide', { reason: 'No such comment' }], [user, 'POST', '/reservations', { eventId: 'none', quantity: 1 }], [user, 'POST', '/tickets/purchase/none'],
  ] as const) assert.equal((await send(who, method, path, body)).status, 404, `${method} ${path}`);
  const { id } = (await send(user, 'POST', `/events/${f.event.id}/comments`, { content: 'x' })).body;
  const replies = await Promise.all([1, 2, 3, 4].map(() => send(user, 'DELETE', `/events/${f.event.id}/comments/${id}`)));
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 409, 409, 409]);
});

test('a change that alters nothing is not recorded, and one that does says what', async () => {
  const f = await make(); const path = `/locations/${f.location.id}`;
  assert.equal((await send(f.admin, 'PATCH', path, { maxCapacity: f.location.maxCapacity })).status, 200);
  assert.equal(await auditCount('LOCATION_UPDATED', f.location.id), 0);
  await send(f.admin, 'PATCH', path, { maxCapacity: 60 });
  const row = await prisma.auditLog.findFirstOrThrow({ where: { action: 'LOCATION_UPDATED', entityId: f.location.id } });
  assert.deepEqual(JSON.parse(row.details!), { maxCapacity: { from: 100, to: 60 } });
});

test('booking belongs to customers, even if a role changes while tickets are held', async () => {
  const f = await make(); const [user, other] = f.attendees;
  const held = await createReservation(f.event.id, user.id, 1);
  for (const who of [other, f.artist, f.admin]) {
    assert.equal((await send(who, 'GET', `/reservations/${held.id}`)).status, who === other ? 404 : 403);
    assert.equal((await send(who, 'POST', `/tickets/purchase/${held.id}`)).status, who === other ? 404 : 403);
  }
  await prisma.user.update({ where: { id: user.id }, data: { role: 'ARTIST' } });
  assert.equal((await send(user, 'POST', `/tickets/purchase/${held.id}`)).status, 403);
  await assert.rejects(purchaseReservation(held.id, user.id), { status: 403 }, 'also when the route check is bypassed');
});
