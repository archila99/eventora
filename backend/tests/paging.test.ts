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
  assert.deepEqual(ids((await list(`cursor=${nextCursor}&date=${dateIn(13)}`)).items), [all[3].event.id], 'another date after the same position');
  assert.deepEqual((await list(`cursor=${nextCursor}&status=CANCELLED`)).items, []); assert.deepEqual((await list(`cursor=${nextCursor}&when=past`)).items, []);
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
