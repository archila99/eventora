import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma.js';
import { createReservation, expireReservation, purchaseReservation } from '../src/services/bookingService.js';
import { auditCount, everyPage, make, overlap, send, setClock, signIn, useApi, withFailingAudit } from './harness.js';

useApi();
type F = Awaited<ReturnType<typeof make>>;
const reason = 'Requested by the owner';
const account = (f: F, action: 'deactivate' | 'reactivate', who: { id: string }, by: { id: string } | null = f.admin, body: object = { reason }) => send(by, 'PATCH', `/admin/users/${who.id}/${action}`, body);
const user = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });
const event = (f: F) => prisma.event.findUniqueOrThrow({ where: { id: f.event.id } });
const details = async (action: string, entityId: string) => JSON.parse((await prisma.auditLog.findFirstOrThrow({ where: { action, entityId } })).details!);

test('deactivating a customer releases their holds and keeps everything they bought or wrote', async () => {
  const f = await make(3, 2); const second = await make(3, 0); const third = await make(3, 0); const [customer, other] = f.attendees;
  await purchaseReservation((await createReservation(f.event.id, customer.id, 1)).id, customer.id);
  const held = [await createReservation(f.event.id, customer.id, 1), await createReservation(second.event.id, customer.id, 2)];
  const lapsed = await createReservation(third.event.id, customer.id, 1); await prisma.reservation.update({ where: { id: lapsed.id }, data: { expiresAt: new Date(Date.now() - 1) } });
  const theirs = await createReservation(f.event.id, other.id, 1);
  await send(customer, 'POST', `/events/${f.event.id}/comments`, { content: 'still here' });
  assert.equal((await account(f, 'deactivate', customer)).status, 200);
  const after = await prisma.reservation.findMany({ where: { userId: customer.id, status: { not: 'CONVERTED' } } });
  assert.deepEqual(held.map(h => after.find(r => r.id === h.id)).map(r => [r!.status, r!.cancellationReason]), [['CANCELLED', 'ACCOUNT_DEACTIVATED'], ['CANCELLED', 'ACCOUNT_DEACTIVATED']]);
  assert.equal(after.find(r => r.id === lapsed.id)!.status, 'EXPIRED');
  assert.equal(await prisma.ticket.count({ where: { userId: customer.id, status: 'SOLD' } }), 1, 'no automatic refund');
  assert.equal(await prisma.ticket.count({ where: { status: 'RESERVED', reservation: { userId: customer.id } } }), 0);
  assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: theirs.id } })).status, 'ACTIVE');
  assert.equal((await send(null, 'GET', `/events/${second.event.id}`)).body.available, 3);
  assert.equal((await send(null, 'GET', `/events/${f.event.id}/comments`)).body.items[0].content, 'still here');
  assert.deepEqual(await details('USER_DEACTIVATED', customer.id), { reason, reservationsReleased: 2, eventsHidden: 0 });
  assert.equal((await send(customer, 'GET', '/tickets/my')).status, 401);
});

test('deactivating an artist hides upcoming events only, and does not cancel or free anything', async () => {
  const f = await make(5, 2); const [owner, visitor] = f.attendees;
  await purchaseReservation((await createReservation(f.event.id, owner.id, 1)).id, owner.id);
  const held = await createReservation(f.event.id, visitor.id, 1);
  const past = await prisma.event.create({ data: { artistId: f.artist.id, locationId: f.location.id, timeSlotId: f.slot.id, date: '2024-05-01', capacity: 5, status: 'APPROVED', startsAt: new Date('2024-05-01T17:00Z'), endsAt: new Date('2024-05-01T18:00Z') } });
  assert.equal((await account(f, 'deactivate', f.artist)).status, 200);
  assert.equal((await send(null, 'GET', `/events/${f.event.id}`)).status, 404); assert.equal((await send(null, 'GET', `/events/${past.id}`)).status, 200);
  assert.equal((await send(visitor, 'POST', '/reservations', { eventId: f.event.id, quantity: 1 })).status, 404);
  assert.equal((await send(visitor, 'POST', `/tickets/purchase/${held.id}`)).status, 409);
  const [ticket] = (await send(owner, 'GET', '/tickets/my')).body.items; assert.deepEqual([ticket.status, ticket.event.unavailable], ['SOLD', true]);
  assert.equal((await event(f)).status, 'APPROVED');
  assert.equal((await everyPage(f.admin, '/admin/events')).find(e => e.id === f.event.id).hiddenReason, null);
  assert.deepEqual(await details('USER_DEACTIVATED', f.artist.id), { reason, reservationsReleased: 0, eventsHidden: 1 });
  assert.equal((await account(f, 'reactivate', f.artist)).status, 200);
  assert.equal((await send(visitor, 'POST', `/tickets/purchase/${held.id}`)).status, 200, 'the hold had not run out');
});

test('repeating a deactivation, even at the same time, changes and records nothing more', async () => {
  const f = await make(); const [customer] = f.attendees;
  const replies = await Promise.all([1, 2, 3].map(() => account(f, 'deactivate', customer)));
  assert.deepEqual(replies.map(r => [r.status, r.body.changed]).sort(), [[200, false], [200, false], [200, true]]);
  const { deletedAt } = await user(customer.id);
  await account(f, 'deactivate', customer, f.admin, { reason: 'Another reason' });
  assert.deepEqual((await user(customer.id)).deletedAt, deletedAt); assert.equal(await auditCount('USER_DEACTIVATED', customer.id), 1);
  assert.equal((await details('USER_DEACTIVATED', customer.id)).reason, reason);
});

test('a reactivated account needs a new login, and gets back only what deactivation took', async () => {
  const f = await make(); const [customer] = f.attendees;
  assert.equal((await account(f, 'reactivate', customer)).status, 409);
  await send(f.admin, 'POST', `/admin/events/${f.event.id}/hide`, { reason: 'Misleading' });
  const comment = (await prisma.eventComment.create({ data: { eventId: f.event.id, userId: f.artist.id, content: 'x' } })).id;
  await send(f.admin, 'POST', `/admin/comments/${comment}/hide`, { reason: 'Misleading' });
  await account(f, 'deactivate', f.artist);
  assert.equal((await account(f, 'reactivate', f.artist, f.admin, {})).status, 400, 'a reason is required');
  assert.equal((await account(f, 'reactivate', f.artist)).status, 200);
  const e = await event(f); assert.equal(e.accountRestrictedAt, null); assert.ok(e.hiddenAt);
  assert.ok((await prisma.eventComment.findUniqueOrThrow({ where: { id: comment } })).hiddenAt);
  assert.equal((await send(null, 'GET', `/events/${f.event.id}`)).status, 404);
  assert.equal((await send(f.artist, 'GET', '/auth/me')).status, 401, 'the old session stays ended');
  await signIn(f.artist); assert.equal((await send(f.artist, 'GET', '/events/my/requests')).status, 200);
  assert.deepEqual(await details('USER_REACTIVATED', f.artist.id), { reason, restrictionsLifted: 1 });
});

test('reactivating an artist does not bring back a cancelled event', async () => {
  const f = await make(); const [customer] = f.attendees; const cancelled = f.event.id;
  await purchaseReservation((await createReservation(cancelled, customer.id, 1)).id, customer.id);
  await send(f.admin, 'POST', `/admin/events/${cancelled}/cancel`, { reason }); const before = await event(f);
  await account(f, 'deactivate', f.artist); await account(f, 'reactivate', f.artist);
  const { updatedAt: _, ...after } = await event(f); const { updatedAt: __, ...expected } = before; assert.deepEqual(after, expected);
  assert.equal((await send(customer, 'POST', '/reservations', { eventId: cancelled, quantity: 1 })).status, 409);
  assert.equal((await send(customer, 'GET', '/tickets/my')).body.items[0].status, 'REFUNDED');
});

test('only administrators manage accounts, never those of administrators, and no secret is shown', async () => {
  const f = await make(); const other = await make(); const [customer, second] = f.attendees;
  for (const action of ['deactivate', 'reactivate'] as const) {
    for (const [by, status] of [[null, 401], [second, 403], [f.artist, 403]] as const) assert.equal((await account(f, action, customer, by)).status, status);
    for (const target of [f.admin, other.admin]) assert.equal((await account(f, action, target)).status, 403);
    assert.equal((await account(f, action, { id: 'none' })).status, 404); assert.equal((await account(f, action, customer, f.admin, { reason: 'no' })).status, 400);
  }
  await account(f, 'deactivate', customer);
  const list = (status: string) => everyPage(f.admin, `/users${status && `?status=${status}`}`);
  const has = async (status: string, id: string) => (await list(status)).some(u => u.id === id);
  assert.deepEqual([await has('', customer.id), await has('active', customer.id), await has('deactivated', customer.id), await has('all', customer.id)], [false, false, true, true]);
  assert.deepEqual([await has('active', second.id), await has('deactivated', second.id)], [true, false]);
  assert.deepEqual(Object.keys((await list('all'))[0]).sort(), ['anonymisedAt', 'closureDueAt', 'createdAt', 'deactivatedAt', 'email', 'emailVerifiedAt', 'id', 'name', 'role']);
  assert.equal((await send(f.admin, 'GET', '/users?status=x')).status, 400); assert.equal((await send(second, 'GET', '/users')).status, 403);
});

test('a failed audit record undoes the whole deactivation or reactivation', async () => {
  const f = await make(); const [customer] = f.attendees; const held = await createReservation(f.event.id, customer.id, 1);
  await withFailingAudit(async () => { for (const who of [customer, f.artist]) assert.equal((await account(f, 'deactivate', who)).status, 500); }, 'USER_DEACTIVATED');
  assert.equal((await user(customer.id)).deletedAt, null); assert.equal((await event(f)).accountRestrictedAt, null);
  assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: held.id } })).status, 'ACTIVE');
  assert.equal((await send(customer, 'GET', '/auth/me')).status, 200);
  await account(f, 'deactivate', f.artist);
  await withFailingAudit(async () => assert.equal((await account(f, 'reactivate', f.artist)).status, 500));
  assert.ok((await user(f.artist.id)).deletedAt); assert.ok((await event(f)).accountRestrictedAt);
});

test('deactivation that overlaps other changes gives a valid result in either order', async () => {
  const both = async (first: () => Promise<any>, second: () => Promise<any>) => (await overlap(first, second)).map(r => r.status);
  for (const accountFirst of [true, false]) {
    const race = async (a: () => Promise<any>, b: () => Promise<any>) => accountFirst ? both(a, b) : (await both(b, a)).reverse();
    // Independent moderation survives reactivation, whichever is saved first.
    let f = await make(); await account(f, 'deactivate', f.artist);
    assert.deepEqual(await race(() => account(f, 'reactivate', f.artist), () => send(f.admin, 'POST', `/admin/events/${f.event.id}/hide`, { reason })), [200, 200]);
    let e = await event(f); assert.ok(e.hiddenAt); assert.equal(e.accountRestrictedAt, null);
    // An event is cancelled once, and its holds are released once.
    f = await make(); const [customer] = f.attendees; const held = await createReservation(f.event.id, customer.id, 2);
    assert.deepEqual(await race(() => account(f, 'deactivate', customer), () => send(f.admin, 'POST', `/admin/events/${f.event.id}/cancel`, { reason })), [200, 200]);
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: held.id } });
    assert.deepEqual([r.status, r.cancellationReason], ['CANCELLED', accountFirst ? 'ACCOUNT_DEACTIVATED' : 'EVENT_CANCELLED']);
    assert.equal(await prisma.ticket.count({ where: { reservationId: held.id, status: 'CANCELLED' } }), 2);
    // A reservation for an artist's event is made before it disappears, or not at all.
    f = await make(); const reserve = () => send(f.attendees[0], 'POST', '/reservations', { eventId: f.event.id, quantity: 1 });
    assert.deepEqual(await race(() => account(f, 'deactivate', f.artist), reserve), [200, accountFirst ? 404 : 201]);
    // Expiry and release both want the same hold.
    f = await make(); const lapsed = await createReservation(f.event.id, f.attendees[0].id, 1); setClock(new Date(lapsed.expiresAt.getTime() + 1));
    const expire = async () => ({ status: await expireReservation(lapsed.id, f.event.id) });
    assert.deepEqual(await race(() => account(f, 'deactivate', f.attendees[0]), expire), [200, !accountFirst]); setClock(undefined);
    assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: lapsed.id } })).status, 'EXPIRED'); assert.equal(await auditCount('RESERVATION_EXPIRED', lapsed.id), 1);
  }
});

test('customers of many shared events can be deactivated at the same time without a deadlock', async () => {
  const f = await make(10, 4); const others = [await make(10, 0), await make(10, 0), await make(10, 0)];
  for (const [i, who] of f.attendees.entries()) for (const x of i % 2 ? [f, ...others] : [...others, f].reverse()) await createReservation(x.event.id, who.id, 1);
  const replies = await Promise.all([...f.attendees.map(who => account(f, 'deactivate', who)), ...others.map(x => send(f.admin, 'POST', `/admin/events/${x.event.id}/cancel`, { reason }))]);
  assert.deepEqual(replies.map(r => r.status), replies.map(() => 200));
  assert.equal(await prisma.reservation.count({ where: { userId: { in: f.attendees.map(a => a.id) }, status: 'ACTIVE' } }), 0);
});
