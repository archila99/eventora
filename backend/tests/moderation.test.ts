import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { prisma } from '../src/lib/prisma.js';
import { createReservation, purchaseReservation } from '../src/services/bookingService.js';
import { auditCount, everyPage, make, overlap, send, setClock, uploads, useApi, withFailingAudit } from './harness.js';

useApi();
type F = Awaited<ReturnType<typeof make>>;
const reason = 'Misleading description';
const moderate = (f: F, action: 'hide' | 'restore' | 'cancel', who: { id: string } = f.admin) => send(who, 'POST', `/admin/events/${f.event.id}/${action}`, { reason });
const event = (f: F) => prisma.event.findUniqueOrThrow({ where: { id: f.event.id } });
const statuses = async (work: Promise<Array<{ status: number }>>) => (await work).map(r => r.status);

test('a hidden event disappears from every public address, for everyone but its artist and administrators', async () => {
  const f = await make(); const rival = await make(); const id = f.event.id;
  writeFileSync(path.join(uploads(), 'poster.png'), 'image');
  await prisma.event.update({ where: { id }, data: { title: 'Secret title', imageUrl: '/api/uploads/poster.png' } });
  await send(f.attendees[0], 'POST', `/events/${id}/comments`, { content: 'Secret comment' });
  const addresses = [`/events/${id}`, `/events/${id}/image`, `/events/${id}/comments`];
  const see = async (who: { id: string } | null) => statuses(Promise.all(addresses.map(a => send(who, 'GET', a))));
  assert.equal((await send(null, 'GET', `/events/${id}`)).body.imageUrl, `/api/events/${id}/image`);
  assert.deepEqual(await see(null), [200, 200, 200]);
  assert.equal((await send(null, 'GET', '/uploads/poster.png')).status, 404, 'there is no way around the event');

  assert.equal((await moderate(f, 'hide')).status, 200);
  for (const who of [null, f.attendees[0], rival.artist]) assert.deepEqual(await see(who), [404, 404, 404]);
  for (const who of [f.artist, f.admin]) assert.deepEqual(await see(who), [200, 200, 200]);
  for (const list of ['/events', `/events?date=${f.event.date}`, '/events?status=CANCELLED', '/events?when=past']) assert.ok(!JSON.stringify(await everyPage(null, list)).includes(id), list);
  const mine = (await send(f.artist, 'GET', '/events/my/requests')).body.items[0];
  assert.deepEqual([mine.isPublic, mine.hiddenReason], [false, reason]);
  const [row] = (await everyPage(f.admin, '/admin/events')).filter(e => e.id === id);
  assert.deepEqual([row.hiddenReason, row.hiddenBy.id], [reason, f.admin.id]);
  // Another artist can't tell a hidden event from a missing one.
  const [hiddenReply, missing] = [await send(rival.artist, 'PATCH', `/events/${id}`, { title: 'x' }), await send(rival.artist, 'PATCH', '/events/none', { title: 'x' })];
  assert.deepEqual(hiddenReply, missing);

  assert.equal((await moderate(f, 'restore')).status, 200);
  const page = (await send(null, 'GET', `/events/${id}`)).body;
  assert.deepEqual([page.isPublic, page.bookingOpen, 'hiddenReason' in page], [true, true, false]);
});

test('hiding pauses booking, keeps sold tickets and the venue, and shows customers only what they need', async () => {
  const f = await make(10, 3); const [owner, holder, visitor] = f.attendees;
  await prisma.event.update({ where: { id: f.event.id }, data: { description: 'Secret text', imageUrl: '/images/city-1.jpg' } });
  await purchaseReservation((await createReservation(f.event.id, owner.id, 1)).id, owner.id);
  const held = await createReservation(f.event.id, holder.id, 1);
  await moderate(f, 'hide');
  assert.equal((await send(visitor, 'POST', '/reservations', { eventId: f.event.id, quantity: 1 })).status, 404);
  assert.equal((await send(holder, 'POST', `/tickets/purchase/${held.id}`)).status, 409);
  assert.equal((await send(visitor, 'POST', `/events/${f.event.id}/comments`, { content: 'x' })).status, 404);
  assert.equal((await send(f.artist, 'POST', '/events', { locationId: f.location.id, timeSlotId: f.slot.id, date: f.event.date, capacity: 1, imageUrl: '/images/city-1.jpg' })).status, 409, 'the venue is still taken');
  const [ticket] = (await send(owner, 'GET', '/tickets/my')).body.items; const [reservation] = (await send(holder, 'GET', '/reservations/my')).body.items;
  const one = (await send(holder, 'GET', `/reservations/${held.id}`)).body;
  assert.equal(ticket.status, 'SOLD');
  for (const booking of [ticket, reservation, one]) {
    assert.equal(booking.event.unavailable, true); assert.equal(booking.event.location.name, f.prefix);
    for (const secret of ['Secret text', 'city-1', reason, 'hiddenAt']) assert.ok(!JSON.stringify(booking).includes(secret), secret);
  }
  await moderate(f, 'restore');
  assert.equal((await send(holder, 'POST', `/tickets/purchase/${held.id}`)).status, 200);
});

test('only administrators moderate events, with a reason, and every step stays on record', async () => {
  const f = await make();
  for (const action of ['hide', 'restore'] as const) {
    for (const [who, status] of [[f.attendees[0], 403], [f.artist, 403]] as const) assert.equal((await moderate(f, action, who)).status, status);
    assert.equal((await send(null, 'POST', `/admin/events/${f.event.id}/${action}`, { reason })).status, 401);
    assert.equal((await send(f.admin, 'POST', `/admin/events/${f.event.id}/${action}`, { reason: 'no' })).status, 400);
  }
  assert.equal((await moderate(f, 'restore')).status, 409);
  assert.deepEqual((await statuses(Promise.all([1, 2, 3].map(() => moderate(f, 'hide'))))).sort(), [200, 409, 409]);
  await moderate(f, 'restore'); await moderate(f, 'hide');
  const history = (await send(f.admin, 'GET', `/admin/audit?entityType=Event&entityId=${f.event.id}`)).body.items;
  assert.deepEqual(history.map((h: any) => [h.action, JSON.parse(h.details).reason, h.userId]), ['EVENT_HIDDEN', 'EVENT_RESTORED', 'EVENT_HIDDEN'].map(a => [a, reason, f.admin.id]));
  for (const action of ['restore', 'hide'] as const) {
    const before = await event(f);
    await withFailingAudit(async () => assert.equal((await moderate(f, action)).status, 500));
    assert.deepEqual(await event(f), before);
    await moderate(f, action);
  }
});

test('restoring lifts moderation only: not cancellation, a deactivated account, or the start time', async () => {
  const f = await make(); const [user] = f.attendees;
  const reserve = () => send(user, 'POST', '/reservations', { eventId: f.event.id, quantity: 1 });
  await prisma.event.update({ where: { id: f.event.id }, data: { accountRestrictedAt: new Date() } });
  assert.equal((await moderate(f, 'restore')).status, 409);
  await moderate(f, 'hide'); assert.equal((await moderate(f, 'restore')).status, 200);
  assert.equal((await send(null, 'GET', `/events/${f.event.id}`)).status, 404); assert.equal((await reserve()).status, 404);
  await prisma.event.update({ where: { id: f.event.id }, data: { accountRestrictedAt: null } });

  await moderate(f, 'hide'); setClock(f.event.startsAt); await moderate(f, 'restore');
  assert.equal((await reserve()).status, 409); setClock(undefined);

  await moderate(f, 'hide'); assert.equal((await moderate(f, 'cancel')).status, 200, 'a hidden event can still be cancelled');
  assert.equal((await moderate(f, 'restore')).status, 200);
  assert.equal((await event(f)).status, 'CANCELLED'); assert.equal((await reserve()).status, 409);
});

test('moderation that overlaps booking or cancellation gives a valid result in either order', async () => {
  for (const hideFirst of [true, false]) {
    let f = await make(); const held = await createReservation(f.event.id, f.attendees[0].id, 1);
    const race = async (other: () => Promise<{ status: number }>) =>
      statuses((hideFirst ? overlap(() => moderate(f, 'hide'), other) : overlap(other, () => moderate(f, 'hide'))) as Promise<Array<{ status: number }>>);
    assert.deepEqual(await race(() => send(f.attendees[0], 'POST', `/tickets/purchase/${held.id}`)), hideFirst ? [200, 409] : [200, 200]);
    assert.equal(await prisma.ticket.count({ where: { eventId: f.event.id, status: hideFirst ? 'RESERVED' : 'SOLD' } }), 1);
    f = await make();
    assert.deepEqual(await race(() => send(f.attendees[0], 'POST', '/reservations', { eventId: f.event.id, quantity: 1 })), hideFirst ? [200, 404] : [201, 200]);
    f = await make();
    assert.deepEqual(await race(() => moderate(f, 'cancel')), [200, 200]);
    const restore = () => moderate(f, 'restore'); f = await make(); await moderate(f, 'hide'); const cancel = () => moderate(f, 'cancel');
    assert.deepEqual(await statuses(hideFirst ? overlap(restore, cancel) : overlap(cancel, restore)), [200, 200]);
    const end = await event(f); assert.deepEqual([end.status, end.hiddenAt], ['CANCELLED', null]);
    assert.equal(await auditCount('EVENT_CANCELLED', f.event.id), 1); assert.equal(await auditCount('EVENT_RESTORED', f.event.id), 1);
  }
});

const say = async (f: F, who: { id: string }, content: string, parentId?: string) => (await send(who, 'POST', `/events/${f.event.id}/comments`, { content, parentId })).body.id as string;
const withdraw = (f: F, who: { id: string } | null, id: string) => send(who, 'DELETE', `/events/${f.event.id}/comments/${id}`);
const moderateComment = (f: F, action: 'hide' | 'restore', id: string, who: { id: string } | null = f.admin) => send(who, 'POST', `/admin/comments/${id}/${action}`, { reason });
const read = async (f: F, who: { id: string } | null) => new Map<string, any>((await send(who, 'GET', `/events/${f.event.id}/comments`)).body.items.map((c: any) => [c.id, c]));

test('withdrawing a comment keeps every reply, and its text is shown to nobody again', async () => {
  const f = await make(10, 3); const [author, second, third] = f.attendees;
  const parent = await say(f, author, 'Secret words'); const reply = await say(f, second, 'A reply', parent); const deep = await say(f, third, 'A deeper reply', reply);
  for (const [who, status] of [[null, 401], [second, 403], [f.artist, 403], [f.admin, 403]] as const) assert.equal((await withdraw(f, who, parent)).status, status);
  assert.equal((await withdraw(f, author, parent)).status, 200);
  for (const who of [null, author, second, f.artist, f.admin]) {
    const list = await read(f, who);
    const { mine: _, createdAt: __, ...place } = list.get(parent);
    assert.deepEqual(place, { id: parent, eventId: f.event.id, parentId: null, state: 'WITHDRAWN', content: null, user: null });
    assert.deepEqual([list.get(reply).content, list.get(reply).parentId, list.get(deep).parentId], ['A reply', parent, reply]);
    assert.ok(!JSON.stringify([...list.values()]).includes('Secret words'));
  }
  assert.equal((await send(third, 'POST', `/events/${f.event.id}/comments`, { content: 'late', parentId: parent })).status, 409);
  assert.equal((await withdraw(f, author, parent)).status, 409); assert.equal(await auditCount('COMMENT_WITHDRAWN', parent), 1);
});

test('hidden text reaches only its author and administrators, and the audit log never holds it', async () => {
  const f = await make(10, 3); const [author, second] = f.attendees;
  const id = await say(f, author, 'Harmful words'); const reply = await say(f, second, 'A reply', id);
  for (const action of ['hide', 'restore'] as const) for (const [who, status] of [[null, 401], [author, 403], [second, 403], [f.artist, 403]] as const) {
    assert.equal((await moderateComment(f, action, id, who)).status, status, 'not even by the artist of the event');
  }
  assert.equal((await send(f.admin, 'POST', `/admin/comments/${id}/hide`, {})).status, 400);
  assert.equal((await moderateComment(f, 'hide', id)).status, 200); assert.equal((await moderateComment(f, 'hide', id)).status, 409);
  for (const who of [null, second, f.artist]) {
    const seen = (await read(f, who)); assert.deepEqual([seen.get(id).state, seen.get(id).content, seen.get(id).user], ['HIDDEN', null, null]);
    assert.ok(!('hiddenReason' in seen.get(id))); assert.equal(seen.get(reply).content, 'A reply');
  }
  for (const who of [author, f.admin]) assert.deepEqual([(await read(f, who)).get(id).content, (await read(f, who)).get(id).hiddenReason], ['Harmful words', reason]);
  assert.equal((await send(second, 'POST', `/events/${f.event.id}/comments`, { content: 'late', parentId: id })).status, 409);
  assert.equal((await moderateComment(f, 'restore', id)).status, 200); assert.equal((await moderateComment(f, 'restore', id)).status, 409);
  assert.equal((await read(f, null)).get(id).content, 'Harmful words');
  const history = await prisma.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: 'asc' } });
  assert.deepEqual(history.map(h => h.action), ['COMMENT_CREATED', 'COMMENT_HIDDEN', 'COMMENT_RESTORED']);
  assert.ok(!JSON.stringify(history).includes('Harmful')); assert.deepEqual(JSON.parse(history[1].details!), { reason, eventId: f.event.id, authorId: author.id });
});

test('withdrawal and moderation stay separate, one after the other or at the same time', async () => {
  const f = await make(); const [author] = f.attendees; let id = await say(f, author, 'one');
  await moderateComment(f, 'hide', id); assert.equal((await withdraw(f, author, id)).status, 200);
  assert.equal((await moderateComment(f, 'restore', id)).status, 409); assert.equal((await read(f, null)).get(id).state, 'WITHDRAWN');
  for (const [action, withdrawnFirst, expected] of [['hide', false, [200, 200]], ['hide', true, [200, 409]], ['restore', false, [200, 200]], ['restore', true, [200, 409]]] as const) {
    id = await say(f, author, action); if (action === 'restore') await moderateComment(f, 'hide', id);
    const [a, b] = [() => withdraw(f, author, id), () => moderateComment(f, action, id)];
    assert.deepEqual(await statuses(withdrawnFirst ? overlap(a, b) : overlap(b, a)), expected, `${action} ${withdrawnFirst}`);
    assert.equal((await read(f, f.admin)).get(id).state, 'WITHDRAWN');
  }
  // A reply that is being written keeps its parent as it was until it is saved.
  for (const replyFirst of [true, false]) {
    id = await say(f, author, 'parent'); const reply = () => send(f.attendees[1], 'POST', `/events/${f.event.id}/comments`, { content: 'reply', parentId: id }); const hide = () => moderateComment(f, 'hide', id);
    assert.deepEqual(await statuses(replyFirst ? overlap(reply, hide) : overlap(hide, reply)), replyFirst ? [201, 200] : [200, 409]);
  }
  id = await say(f, author, 'atomic');
  await withFailingAudit(async () => { assert.equal((await withdraw(f, author, id)).status, 500); assert.equal((await moderateComment(f, 'hide', id)).status, 500); });
  assert.equal((await read(f, null)).get(id).state, 'VISIBLE'); await moderateComment(f, 'hide', id);
  await withFailingAudit(async () => assert.equal((await moderateComment(f, 'restore', id)).status, 500)); assert.equal((await read(f, null)).get(id).state, 'HIDDEN');
});

test('comments follow the rules for length, parents, depth and the state of the event', async () => {
  const f = await make(); const other = await make(); const [a, b] = f.attendees; const path = `/events/${f.event.id}/comments`;
  for (const content of ['', '   ', 'x'.repeat(501), undefined, 5]) assert.equal((await send(a, 'POST', path, { content })).status, 400);
  const elsewhere = await say(other, other.attendees[0], 'elsewhere');
  for (const parentId of ['none', elsewhere]) assert.equal((await send(a, 'POST', path, { content: 'x', parentId })).status, 400);
  assert.equal((await withdraw(f, other.attendees[0], elsewhere)).status, 404, 'an address must name the right event');
  let parentId = await say(f, a, '1'); assert.equal((await send(a, 'POST', path, { content: 'x', parentId })).status, 403);
  for (let level = 2; level <= 5; level++) parentId = await say(f, level % 2 ? a : b, String(level), parentId);
  assert.equal((await send(b, 'POST', path, { content: '6', parentId })).status, 409);
  for (const who of [f.artist, f.admin]) assert.equal((await send(who, 'POST', path, { content: 'x' })).status, 201);
  assert.equal((await send(null, 'POST', path, { content: 'x' })).status, 401);
  await moderate(f, 'cancel'); assert.equal((await send(a, 'POST', path, { content: 'x' })).status, 409);
  assert.equal((await withdraw(f, a, (await prisma.eventComment.findFirstOrThrow({ where: { eventId: f.event.id, content: '1' } })).id)).status, 200, 'authors can always withdraw');
});
