import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma.js';
import { createReservation, purchaseReservation } from '../src/services/bookingService.js';
import { everyPage, make, send, useApi, searching } from './harness.js';
import { dateIn } from './helpers.js';

useApi();
type F = Awaited<ReturnType<typeof make>>;
const DAY = 86_400_000; const reason = 'Search test';
const found = async (query: string) => (await everyPage(null, `/events?${query}`)).map(e => e.id);
const search = (text: string, more = '') => found(`search=${encodeURIComponent(text)}${more}`);
/** Four events, one after another, each with "Harp" in another place. */
async function harps() {
  const [title, description, artist, venue] = [await make(5, 1), await make(5, 0), await make(5, 0), await make(5, 0)]; const all = [title, description, artist, venue];
  for (const [i, f] of all.entries()) await prisma.event.update({ where: { id: f.event.id }, data: { startsAt: new Date(f.event.startsAt.getTime() + i * DAY), endsAt: new Date(f.event.endsAt.getTime() + i * DAY), date: dateIn(60 + i), title: 'Evening', description: '' } });
  await prisma.event.update({ where: { id: title.event.id }, data: { title: 'A HARP night' } }); await prisma.event.update({ where: { id: description.event.id }, data: { description: 'Music\nfor harp and flute, 100% live' } });
  await prisma.user.update({ where: { id: artist.artist.id }, data: { name: 'The Harpists' } }); await prisma.location.update({ where: { id: venue.location.id }, data: { name: `Harp Hall ${venue.prefix}` } });
  return all;
}
const ids = (...list: F[]) => list.map(f => f.event.id);

test('a search finds title, description, artist and venue, in any case, and every word has to match', async () => {
  const all = await harps(); const [title, description, artist, venue] = all;
  for (const text of ['harp', 'HARP', '  hArP  ']) assert.deepEqual(await search(text), ids(...all), text);
  for (const [text, expected] of [['harp night', [title]], ['flute', [description]], ['harpists evening', [artist]], ['hall harp', [venue]], ['harp trumpet', []], ['nothing-like-this', []]] as Array<[string, F[]]>) assert.deepEqual(await search(text), ids(...expected), text);
  // Signs with a meaning in SQL are ordinary text.
  assert.deepEqual(await search('100%'), ids(description)); for (const text of ['%', 'h_rp', '\\', "' OR 1=1 --", '"; DROP TABLE']) assert.deepEqual(await search(text), text === '%' ? ids(description) : [], text);
  for (const empty of ['', '   ', '\t']) assert.deepEqual(await search(empty), ids(...all), 'no search');
  assert.deepEqual(await search('example.invalid'), [], 'email addresses are not searched'); assert.deepEqual(await search(title.artist.id), []);
  const [event] = (await send(null, 'GET', '/events?search=night')).body.items; assert.deepEqual(Object.keys(event.artist).sort(), ['id', 'name']); assert.ok(!JSON.stringify(event).includes('@'));
});

test('venue, dates and time narrow a search, and pages keep its order', async () => {
  const all = await harps(); const [title, description, artist, venue] = all;
  assert.deepEqual(await search('harp', `&locationId=${artist.location.id}`), ids(artist)); assert.deepEqual(await found('locationId=unknown'), []); assert.deepEqual(await found('locationId='), ids(...all));
  assert.deepEqual(await search('harp', `&fromDate=${dateIn(61)}&toDate=${dateIn(62)}`), ids(description, artist)); assert.deepEqual(await found(`toDate=${dateIn(60)}`), ids(title)); assert.deepEqual(await found(`fromDate=${dateIn(63)}&toDate=`), ids(venue));
  for (const limit of [1, 2, 3]) assert.deepEqual(await search('harp', `&limit=${limit}`), ids(...all), `pages of ${limit}`);
  await prisma.event.update({ where: { id: title.event.id }, data: { startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() - DAY / 2) } });
  assert.deepEqual(await search('harp', '&when=upcoming'), ids(description, artist, venue)); assert.deepEqual(await search('harp', '&when=past'), ids(title));
  const first = (await send(null, 'GET', '/events?search=harp&limit=1')).body.nextCursor;
  assert.deepEqual((await send(null, 'GET', `/events?search=HARP&cursor=${first}`)).body.items.length, 2, 'the same search in other letters');
  for (const other of ['', 'search=flute&', 'search=harp&when=past&', `search=harp&locationId=${venue.location.id}&`]) assert.equal((await send(null, 'GET', `/events?${other}cursor=${first}`)).status, 400, other);
});

test('a search never shows events that are hidden, cancelled or from a deactivated artist', async () => {
  const [hidden, cancelled, restricted, open] = await harps(); await send(hidden.admin, 'POST', `/admin/events/${hidden.event.id}/hide`, { reason });
  await send(cancelled.artist, 'POST', `/events/${cancelled.event.id}/cancel`, { reason }); await send(restricted.admin, 'PATCH', `/admin/users/${restricted.artist.id}/deactivate`, { reason });
  assert.deepEqual(await search('harp'), ids(open)); assert.deepEqual(await found(`locationId=${hidden.location.id}`), []); assert.deepEqual(await search('harpists'), []);
  assert.deepEqual(await search('harp', '&status=CANCELLED'), ids(cancelled), 'cancelled ones only when asked for, as before');
});

test('invalid searches are refused with the name of the field', async () => {
  for (const [query, field] of [[`search=${'x'.repeat(101)}`, 'search'], [`search=${'a b c d e f g h i j k'.replace(/ /g, '%20')}`, 'search'], ['search=a&search=b', 'search'], ['locationId=a%20b', 'locationId'], [`locationId=${'x'.repeat(101)}`, 'locationId'],
    ['toDate=2027-02-30', 'toDate'], ['fromDate=soon', 'fromDate'], ['fromDate=2027-02-02&toDate=2027-02-01', 'toDate'], ['when=all', 'when'], ['limit=101', 'limit'], ['cursor=abc', 'cursor']]) {
    const reply = await send(null, 'GET', `/events?${query}`); assert.equal(reply.status, 400, query); assert.ok(reply.body.error.startsWith(`${field}:`), reply.body.error);
  }
  assert.equal((await send(null, 'GET', `/events?search=${'x'.repeat(100)}`)).status, 200); assert.notEqual((await send(null, 'GET', '/events?search=a%00b')).status, 200);
});

test('administrators search accounts, events, reservations and purchases, page by page', async () => {
  const f = await make(10, 5); const g = await make(10, 1); const mark = f.prefix.slice(5, 13); await prisma.event.update({ where: { id: f.event.id }, data: { title: 'Harp & Voice' } }); await prisma.event.update({ where: { id: g.event.id }, data: { title: 'Other' } });
  const bought = []; for (const a of f.attendees) { const r = await createReservation(f.event.id, a.id, 1); bought.push({ r, ticket: (await purchaseReservation(r.id, a.id))[0] }); } const held = await createReservation(g.event.id, g.attendees[0].id, 2);
  const of = async (path: string, text: string, more = '') => (await everyPage(f.admin, `${path}?limit=2${more}`, searching(text))).map(x => x.id);
  // Accounts: name, email and whole ID. All five have the same mark, so they fill several pages.
  assert.deepEqual((await of('/users', mark.toUpperCase())).sort(), [f.artist, f.admin, ...f.attendees].map(u => u.id).sort()); assert.deepEqual(await of('/users', `${mark}_3@example`), []); assert.deepEqual(await of('/users', `_3@example ${mark}`), [f.attendees[3].id]);
  assert.deepEqual(await of('/users', f.attendees[2].id), [f.attendees[2].id]); assert.deepEqual(await of('/users', f.attendees[2].id.slice(0, -1)), [], 'only whole IDs');
  await send(f.admin, 'PATCH', `/admin/users/${f.attendees[4].id}/deactivate`, { reason }); assert.equal((await of('/users', mark)).length, 6); assert.deepEqual(await of('/users', mark, '&status=deactivated'), [f.attendees[4].id]);
  for (const text of ['harp', f.artist.name, f.location.name, f.event.id]) assert.deepEqual(await of('/admin/events', text), [f.event.id], text); assert.deepEqual(await of('/admin/events', 'harp', '&when=past'), []);
  const newest = [...bought].reverse();
  for (const text of ['voice', mark]) { assert.deepEqual(await of('/admin/reservations', text), newest.map(b => b.r.id)); assert.deepEqual(await of('/admin/purchases', text), newest.map(b => b.ticket.id)); }
  assert.deepEqual(await of('/admin/reservations', held.id), [held.id]); assert.deepEqual(await of('/admin/reservations', 'harp', `&eventId=${g.event.id}`), []);
  for (const text of [bought[1].ticket.id, bought[1].r.id, bought[1].r.id.toUpperCase()]) assert.deepEqual(await of('/admin/purchases', text), [bought[1].ticket.id]);
  for (const path of ['/users', '/admin/events', '/admin/reservations', '/admin/purchases']) {
    assert.deepEqual(await of(path, 'nothing-like-this'), []); const ask = (text: string, more = '', who: { id: string } | null = f.admin) => send(who, 'GET', `${path}?limit=1${more}`, undefined, searching(text));
    const reply = await ask(path === '/admin/events' ? 'test' : mark); assert.ok(reply.body.nextCursor, path); assert.doesNotMatch(JSON.stringify(reply.body), /password|tokenHash|unused/);
    assert.equal((await ask('other', `&cursor=${reply.body.nextCursor}`)).status, 400); assert.equal((await ask('x'.repeat(101))).status, 400); assert.equal((await ask('Zoë 100%')).status, 200);
    // In the address it could end up in the log of the web server.
    const inAddress = await send(f.admin, 'GET', `${path}?search=${mark}`); assert.equal(inAddress.status, 400); assert.match(inAddress.body.error, /X-Search/);
    for (const broken of ['%', '%00', '%E0%A4%A']) assert.equal((await send(f.admin, 'GET', path, undefined, { 'X-Search': broken })).status, 400, broken);
    for (const [who, status] of [[null, 401], [f.artist, 403], [f.attendees[0], 403]] as const) { const refused = await ask(mark, '', who); assert.equal(refused.status, status); assert.equal(refused.body.items, undefined); }
  }
});
