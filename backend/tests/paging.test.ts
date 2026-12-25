import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma.js';
import { createReservation, purchaseReservation } from '../src/services/bookingService.js';
import { everyPage, make, send, useApi } from './harness.js';
import { dateIn } from './helpers.js';

useApi();
type F = Awaited<ReturnType<typeof make>>;
const MINUTE = 60_000; const DAY = 1440 * MINUTE; const reason = 'Paging test';
/** Events at different venues by different artists. All start at the same moment unless moved. */
const several = async (n: number) => { const list: F[] = []; for (let i = 0; i < n; i++) list.push(await make(10, 0)); return list; };
const move = (f: F, startsAt: Date) => prisma.event.update({ where: { id: f.event.id }, data: { startsAt, endsAt: new Date(startsAt.getTime() + 60 * MINUTE), date: startsAt.toISOString().slice(0, 10) } });
const ago = (days: number, minutes = 0) => new Date(Date.now() - days * DAY - minutes * MINUTE);
const list = async (query = '') => { const r = await send(null, 'GET', `/events?${query}`); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body as { items: any[]; nextCursor: string | null }; };
const ids = (items: Array<{ id: string }>) => items.map(e => e.id);

test('public events come 24 at a time in one fixed order, also when all start at the same moment', async () => {
  assert.deepEqual(await list(), { items: [], nextCursor: null });
  const all = await several(24); assert.deepEqual([(await list()).items.length, (await list()).nextCursor], [24, null], 'exactly one page');
  all.push(await make(10, 0)); const first = await list(); assert.equal(first.items.length, 24); assert.ok(first.nextCursor);
  const rest = await list(`cursor=${first.nextCursor}`); assert.deepEqual([rest.items.length, rest.nextCursor], [1, null], 'a last page that is not full');
  const expected = ids(all.map(f => f.event)).sort(); const everything = await everyPage(null, '/events');
  assert.deepEqual(ids(everything), expected); assert.deepEqual(ids([...first.items, ...rest.items]), expected);
  for (const limit of [1, 7, 24, 100]) assert.deepEqual(ids(await everyPage(null, `/events?limit=${limit}`)), expected, `pages of ${limit}`);
  assert.equal((await list('limit=7')).items.length, 7);
  for (const query of ['limit=101', 'limit=0', 'limit=x', 'cursor=x', 'cursor=', 'limit=5&limit=6', 'when=never', 'when=past&status=CANCELLED', `cursor=${first.nextCursor}!`]) {
    const reply = await send(null, 'GET', `/events?${query}`); assert.equal(reply.status, 400, query); assert.equal(typeof reply.body.error, 'string');
  }
});

test('upcoming events are the default, and past ones have to be asked for', async () => {
  const [soon, later, yesterday, longAgo, cancelledPast, hiddenPast, running] = await several(7);
  await move(soon, ago(-2)); await move(yesterday, ago(1)); await move(longAgo, ago(400)); await move(cancelledPast, ago(5)); await move(hiddenPast, ago(6)); await move(running, ago(0, 5));
  await prisma.event.update({ where: { id: cancelledPast.event.id }, data: { status: 'CANCELLED', cancelledAt: ago(7), cancelledById: cancelledPast.artist.id, cancellationReason: reason } });
  await prisma.event.update({ where: { id: hiddenPast.event.id }, data: { hiddenAt: ago(1), hiddenById: hiddenPast.admin.id, hiddenReason: reason } });
  assert.deepEqual(ids((await list()).items), ids([soon.event, later.event]));
  const past = (await list('when=past')).items; assert.deepEqual(ids(past), ids([running.event, yesterday.event, longAgo.event]), 'latest first; one that has begun can no longer be booked');
  assert.ok(past.every(e => !e.bookingOpen)); assert.deepEqual(ids(await everyPage(null, '/events?when=past&limit=1')), ids(past));
  assert.deepEqual(ids((await list(`when=past&fromDate=${dateIn(-30)}`)).items), ids([running.event, yesterday.event]));
  assert.deepEqual([(await list('status=CANCELLED')).items, (await list(`date=${dateIn(-1)}`)).items], [[], []]);
  assert.deepEqual(ids((await list(`date=${dateIn(2)}`)).items), [soon.event.id]);
});

test('changes between two pages never repeat an event or show one that is no longer public', async () => {
  const all = await several(8); for (const [i, f] of all.entries()) await move(f, ago(-10 - i));
  const first = await list('limit=2'); const next = () => list(`limit=10&cursor=${first.nextCursor}`); assert.deepEqual(ids(first.items), ids([all[0].event, all[1].event]));
  const before = await make(10, 0); await move(before, ago(-9)); const between = await make(10, 0); await move(between, ago(-13.5));
  await send(all[2].admin, 'POST', `/admin/events/${all[2].event.id}/hide`, { reason });
  await send(all[4].artist, 'POST', `/events/${all[4].event.id}/cancel`, { reason });
  await send(all[5].admin, 'PATCH', `/admin/users/${all[5].artist.id}/deactivate`, { reason });
  await move(all[3], ago(0, 1)); // it has begun meanwhile
  assert.deepEqual(ids((await next()).items), ids([between.event, all[6].event, all[7].event]), 'new events appear only after the position');
  assert.equal((await list()).items[0].id, before.event.id, 'starting again shows everything');
  // The event that the cursor names may itself disappear: the position still holds.
  await send(all[1].admin, 'POST', `/admin/events/${all[1].event.id}/hide`, { reason }); assert.equal((await next()).items.length, 3);
});

test('a cursor carries no permission, and the filters of each request count', async () => {
  const all = await several(4); for (const [i, f] of all.entries()) await move(f, ago(-10 - i));
  const { nextCursor } = await list('limit=1'); await send(all[2].admin, 'POST', `/admin/events/${all[2].event.id}/hide`, { reason });
  assert.deepEqual(ids((await list(`cursor=${nextCursor}`)).items), ids([all[1].event, all[3].event]));
  // Under other filters the position would leave events out, so it is refused. A cursor with filters keeps applying them.
  for (const other of [`date=${dateIn(13)}`, 'status=CANCELLED', 'when=past', 'search=test', 'locationId=x', `toDate=${dateIn(99)}`]) {
    const reply = await send(null, 'GET', `/events?cursor=${nextCursor}&${other}`); assert.equal(reply.status, 400, other); assert.match(reply.body.error, /other filters/);
  }
  const ranged = await list(`limit=1&fromDate=${dateIn(1)}`); assert.deepEqual(ids((await list(`fromDate=${dateIn(1)}&when=upcoming&search=&cursor=${ranged.nextCursor}`)).items), ids([all[1].event, all[3].event]));
  assert.equal((await send(null, 'GET', `/events?cursor=${ranged.nextCursor}`)).status, 400);
  // The place of a hidden event, as someone who knows its ID could write it.
  const hidden = await prisma.event.findUniqueOrThrow({ where: { id: all[2].event.id } });
  const forged = Buffer.from(`${new Date(hidden.startsAt.getTime() - 1).toISOString()} ${hidden.id}`).toString('base64url');
  assert.deepEqual(ids((await list(`cursor=${forged}`)).items), [all[3].event.id]);
});

test('availability on a page counts sold and reserved tickets of exactly the events on it', async () => {
  const f = await make(10, 3); const other = await make(10, 1); await move(other, ago(-5));
  await purchaseReservation((await createReservation(f.event.id, f.attendees[0].id, 2)).id, f.attendees[0].id); await createReservation(f.event.id, f.attendees[1].id, 1);
  const { id } = await createReservation(f.event.id, f.attendees[2].id, 2); await prisma.reservation.update({ where: { id }, data: { status: 'EXPIRED' } }); await prisma.ticket.updateMany({ where: { reservationId: id }, data: { status: 'EXPIRED' } });
  const [sold] = await purchaseReservation((await createReservation(other.event.id, other.attendees[0].id, 1)).id, other.attendees[0].id); await send(f.admin, 'POST', `/admin/tickets/${sold.id}/refund`);
  const shown = (e: any) => [e.id, e.taken, e.available]; const { items } = await list();
  assert.deepEqual(items.map(shown), [[other.event.id, 0, 10], [f.event.id, 3, 7]]);
  for (const e of items) assert.deepEqual(shown((await send(null, 'GET', `/events/${e.id}`)).body), shown(e), 'the list and the page of the event agree');
  assert.deepEqual((await everyPage(null, '/events?limit=1')).map(shown), items.map(shown));
});

const n = 120;
/** Rows made at the same moment, so that only the ID decides their order, with IDs that belong to this fixture. */
const rows = <T extends object>(f: F, kind: string, row: (i: number) => T) => Array.from({ length: n }, (_, i) => ({ id: `${f.prefix}_${kind}_${String(i).padStart(3, '0')}`, createdAt: ago(1), ...row(i) }));

test('every growing list is complete across its pages, newest first, and never sends more than asked', async () => {
  const f = await make(10, 1); const [customer] = f.attendees; const eventId = f.event.id; const userId = customer.id; const at = ago(1);
  const holds = rows(f, 'r', () => ({ eventId, userId, quantity: 1, status: 'CONVERTED', expiresAt: at })); await prisma.reservation.createMany({ data: holds });
  const tickets = rows(f, 't', i => ({ eventId, userId, reservationId: holds[i].id, status: i % 2 ? 'SOLD' : 'REFUNDED', purchasedAt: at, ...(i % 2 ? {} : { refundedAt: at, refundReason: 'ADMIN_REFUND' }) })); await prisma.ticket.createMany({ data: tickets });
  const audit = rows(f, 'a', () => ({ userId, action: 'TEST', entityType: 'Test', entityId: eventId })); await prisma.auditLog.createMany({ data: audit });
  const comments = rows(f, 'c', () => ({ eventId, userId, content: 'x' })); await prisma.eventComment.createMany({ data: comments });
  const past = rows(f, 'e', i => { const startsAt = ago(1 + i); return { artistId: f.artist.id, locationId: f.location.id, timeSlotId: f.slot.id, capacity: 1, date: startsAt.toISOString().slice(0, 10), startsAt, endsAt: new Date(startsAt.getTime() + MINUTE) }; }); await prisma.event.createMany({ data: past });
  const newest = (list: Array<{ id: string }>) => ids(list).reverse();
  const lists: Array<[who: { id: string } | null, path: string, expected: string[], size?: number, maximum?: number]> = [
    [f.admin, `/admin/reservations?eventId=${eventId}`, newest(holds)], [f.admin, `/admin/purchases?eventId=${eventId}`, newest(tickets)], [f.admin, `/admin/audit?entityType=Test&entityId=${eventId}`, newest(audit)],
    [f.admin, '/admin/events?when=past', ids(past)], [f.admin, '/admin/events?when=upcoming', [eventId]], [f.admin, '/admin/events', [...newest(past), eventId]], [f.artist, '/events/my/requests?', [eventId, ...ids(past)]],
    [customer, '/reservations/my?', newest(holds)], [customer, '/tickets/my?', newest(tickets)], [null, `/events/${eventId}/comments?`, newest(comments), 200, 200],
  ];
  for (const [who, path, expected, size = 50, maximum = 100] of lists) {
    const get = (query: string) => send(who, 'GET', `${path}${path.includes('?') ? '&' : '?'}${query}`);
    const first = (await get('')).body; assert.equal(first.items.length, Math.min(size, expected.length), path); assert.equal(first.nextCursor === null, expected.length <= size, path);
    for (const limit of [size, 7]) assert.deepEqual(ids(await everyPage(who, `${path}${path.includes('?') ? '&' : '?'}limit=${limit}`)), expected, `${path} in pages of ${limit}`);
    assert.equal((await get(`limit=${maximum}`)).status, 200);
    for (const query of [`limit=${maximum + 1}`, 'limit=0', 'cursor=nonsense', 'cursor=a&cursor=b']) assert.equal((await get(query)).status, 400, `${path} ${query}`);
  }
  const accounts = await everyPage(f.admin, '/users?status=all&limit=1'); assert.deepEqual(ids(accounts), ids((await send(f.admin, 'GET', '/users?status=all')).body.items)); assert.equal(accounts.length, 3);
  assert.ok(!JSON.stringify([accounts, ...(await Promise.all(lists.map(async ([who, path]) => (await send(who, 'GET', path)).body)))]).match(/password|tokenHash|codeHash/));
  assert.equal((await send(f.admin, 'GET', '/users?limit=101')).status, 400); assert.equal((await send(f.admin, 'GET', '/admin/events?when=never')).status, 400);
});

test('records that arrive or change while an administrator turns pages are neither repeated nor lost', async () => {
  const f = await make(10, 1); const eventId = f.event.id; const userId = f.attendees[0].id; const at = ago(1);
  const holds = rows(f, 'r', () => ({ eventId, userId, quantity: 1, status: 'CONVERTED', expiresAt: at })); await prisma.reservation.createMany({ data: holds });
  await prisma.ticket.createMany({ data: rows(f, 't', i => ({ eventId, userId, reservationId: holds[i].id, status: 'SOLD', purchasedAt: at })) });
  const path = `/admin/purchases?eventId=${eventId}`; const first = (await send(f.admin, 'GET', path)).body;
  const later = await prisma.ticket.create({ data: { eventId, userId, status: 'SOLD', purchasedAt: new Date() } }); // someone buys meanwhile
  const refund = async (ticket: string) => assert.equal((await send(f.admin, 'POST', `/admin/tickets/${ticket}/refund`)).status, 200);
  await refund(first.items[49].id); await refund(`${f.prefix}_t_000`);
  const rest = [...(await send(f.admin, 'GET', `${path}&cursor=${first.nextCursor}`)).body.items]; assert.equal(rest.length, 50);
  assert.equal(new Set([...ids(first.items), ...ids(rest)]).size, 100); const all = await everyPage(f.admin, path); assert.deepEqual([all.length, all[0].id], [n + 1, later.id]);
  assert.deepEqual([all.find(t => t.id === `${f.prefix}_t_000`).status, all.filter(t => t.status === 'REFUNDED').length], ['REFUNDED', 2]);
});

test('older comments stay reachable, with replies, empty places and what only some people may read', async () => {
  const f = await make(10, 2); const [author, reader] = f.attendees; const eventId = f.event.id;
  const list = rows(f, 'c', i => ({ eventId, userId: author.id, content: `text ${i}`, createdAt: ago(1, n - i), parentId: i === n - 1 ? `${f.prefix}_c_000` : null })); await prisma.eventComment.createMany({ data: list });
  await send(author, 'DELETE', `/events/${eventId}/comments/${list[0].id}`); await send(f.admin, 'POST', `/admin/comments/${list[1].id}/hide`, { reason });
  const path = `/events/${eventId}/comments?limit=50`; const first = (await send(reader, 'GET', path)).body.items;
  assert.deepEqual([first[0].parentId, ids(first).includes(list[0].id)], [list[0].id, false], 'a reply can come before what it answers');
  const seen = async (who: { id: string } | null) => { const all = new Map((await everyPage(who, path)).map(c => [c.id, c])); assert.equal(all.size, n); assert.ok([...all.values()].every(c => !c.parentId || all.has(c.parentId))); return [list[0], list[1], list[2]].map(c => [all.get(c.id).state, all.get(c.id).content]); };
  for (const who of [null, reader]) assert.deepEqual(await seen(who), [['WITHDRAWN', null], ['HIDDEN', null], ['VISIBLE', 'text 2']]);
  for (const who of [author, f.admin]) assert.deepEqual(await seen(who), [['WITHDRAWN', null], ['HIDDEN', 'text 1'], ['VISIBLE', 'text 2']]);
});

test('every reply finds its parent, whatever the page size and state of the conversation', async () => {
  const f = await make(10, 2); const [author, reader] = f.attendees; const eventId = f.event.id; const id = (i: number) => `${f.prefix}_c_${i}`;
  // Three conversations, written in turns: 0 < 3 < 6 < 9 < 12, 1 < 4 < 7 < 10 < 13 and 2 < 5 < 8 < 11 < 14.
  await prisma.eventComment.createMany({ data: Array.from({ length: 15 }, (_, i) => ({ id: id(i), eventId, userId: author.id, content: `text ${i}`, createdAt: ago(1, 20 - i), parentId: i > 2 ? id(i - 3) : null })) });
  for (const i of [0, 6]) await send(author, 'DELETE', `/events/${eventId}/comments/${id(i)}`); for (const i of [1, 7]) await send(f.admin, 'POST', `/admin/comments/${id(i)}/hide`, { reason });
  for (const limit of [1, 2, 4, 7, 15]) for (const who of [null, reader, author, f.admin]) {
    const all = await everyPage(who, `/events/${eventId}/comments?limit=${limit}`); assert.equal(all.length, 15);
    for (const c of all) { const i = Number(c.id.split('_').at(-1)); assert.equal(c.parentId, i > 2 ? id(i - 3) : null); assert.equal(c.state, [0, 6].includes(i) ? 'WITHDRAWN' : [1, 7].includes(i) ? 'HIDDEN' : 'VISIBLE'); if (c.state === 'WITHDRAWN' || c.state === 'HIDDEN' && who !== author && who !== f.admin) assert.deepEqual([c.content, c.user], [null, null]); }
  }
});
