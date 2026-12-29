/** Every endpoint against every kind of person. A new route fails the first test until it has a row here. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Router } from 'express';
import { eventTimes } from '../src/lib/eventTime.js';
import { prisma } from '../src/lib/prisma.js';
import { apiRouter } from '../src/routes/api.js';
import { createReservation, purchaseReservation } from '../src/services/bookingService.js';
import { make, send, signIn, useApi } from './harness.js';

useApi();
const reason = 'Permission test';

/** One of everything: `f` owns the event, `customer` the bookings and comment. */
async function world() {
  const f = await make(10, 5); const rival = await make(10, 0); const [customer, other, gone, closedAccount, bystander] = f.attendees; const id = f.event.id;
  const ticket = (await purchaseReservation((await createReservation(id, customer.id, 1)).id, customer.id))[0];
  const held = await createReservation(id, customer.id, 1);
  const comment = await prisma.eventComment.create({ data: { eventId: id, userId: customer.id, content: 'x' } });
  const hidden = { hiddenAt: new Date(), hiddenById: f.admin.id, hiddenReason: reason };
  const hiddenComment = await prisma.eventComment.create({ data: { eventId: id, userId: customer.id, content: 'x', ...hidden } });
  const date = f.freeDate(1);
  const hiddenEvent = await prisma.event.create({ data: { artistId: f.artist.id, locationId: f.location.id, timeSlotId: f.slot.id, date, ...eventTimes(date, '13:00', '17:00'), capacity: 5, imageUrl: '/api/uploads/none.png', ...hidden } });
  // The strongest deactivated account: an administrator whose session somehow survived.
  await signIn(gone); await prisma.user.update({ where: { id: gone.id }, data: { role: 'ADMIN', deletedAt: new Date() } });
  await prisma.user.update({ where: { id: closedAccount.id }, data: { deletedAt: new Date() } });
  return { f, rival, customer, other, gone, closedAccount, bystander, id, ticket, held, comment, hiddenComment, hiddenEvent, actors: [null, customer, other, f.artist, rival.artist, f.admin, gone] };
}
type World = Awaited<ReturnType<typeof world>>;

/** Everything a request could have changed. */
const snapshot = async (w: World) => JSON.stringify([
  await prisma.event.findMany({ where: { artistId: { in: [w.f.artist.id, w.rival.artist.id] } }, orderBy: { id: 'asc' } }), await prisma.eventComment.findMany({ where: { eventId: w.id }, orderBy: { id: 'asc' } }),
  await prisma.reservation.findMany({ where: { eventId: { in: [w.id, w.hiddenEvent.id] } }, orderBy: { id: 'asc' } }), await prisma.ticket.findMany({ where: { eventId: w.id }, orderBy: { id: 'asc' } }),
  await prisma.location.findMany({ orderBy: { id: 'asc' } }), await prisma.timeSlot.findMany({ orderBy: { id: 'asc' } }), await prisma.user.findMany({ orderBy: { id: 'asc' } }),
  await prisma.session.findMany({ select: { id: true }, orderBy: { id: 'asc' } }), await prisma.auditLog.count(),
]);

//                    visitor, customer, other customer, artist (owner), other artist, administrator, deactivated
const everyone = (status: number) => Array(7).fill(status);
const signedIn = (status: number) => [401, status, status, status, status, status, 401];
const onlyAdmin = (status = 200) => [401, 403, 403, 403, 403, status, 401];
const onlyOwner = [401, 403, 403, 200, 403, 403, 401];
const customers = [401, 200, 200, 403, 403, 403, 401];
type Row = [route: string, expected: number[], path?: (w: World) => string, body?: (w: World) => object, note?: string];
const ROWS: Row[] = [
  ['GET /health', everyone(200)], ['GET /health/db', everyone(200)], ['GET /health/storage', everyone(200)], ['GET /config', everyone(200)],

  ['POST /auth/register', everyone(400)], ['GET /auth/register', everyone(200)], ['POST /auth/register/resend', everyone(410)], ['POST /auth/register/verify', everyone(400)],
  ['POST /auth/login', everyone(400)], ['POST /auth/password/forgot', everyone(400)], ['POST /auth/password/reset', everyone(400)], ['POST /auth/logout', everyone(200)],
  ['POST /auth/password/change', signedIn(400)], ['GET /auth/me', signedIn(200)], ['GET /auth/sessions', signedIn(200)], ['POST /auth/logout-everywhere', signedIn(200)],
  ['DELETE /auth/sessions/:id', signedIn(404), () => '/auth/sessions/none'],

  ['GET /users', onlyAdmin()],
  ['GET /locations', everyone(200)], ['GET /locations/all', onlyAdmin()], ['GET /locations/:id', everyone(200), w => `/locations/${w.f.location.id}`],
  ['POST /locations', onlyAdmin(201), undefined, w => ({ name: w.f.prefix, maxCapacity: 5 })],
  ['PATCH /locations/:id', onlyAdmin(), w => `/locations/${w.f.location.id}`, () => ({ maxCapacity: 90 })], ['DELETE /locations/:id', onlyAdmin(204), w => `/locations/${w.f.location.id}`],
  ['GET /time-slots', everyone(200)], ['GET /time-slots/all', onlyAdmin()], ['GET /time-slots/available', [401, 403, 403, 200, 200, 403, 401], w => `/time-slots/available?locationId=${w.f.location.id}&date=${w.f.freeDate(5)}`], ['GET /time-slots/:id', everyone(200), w => `/time-slots/${w.f.slot.id}`],
  ['POST /time-slots', onlyAdmin(201), undefined, w => ({ name: w.f.prefix, startTime: '10:00', endTime: '11:00' })],
  ['PATCH /time-slots/:id', onlyAdmin(), w => `/time-slots/${w.f.slot.id}`, () => ({ isActive: false })], ['DELETE /time-slots/:id', onlyAdmin(204), w => `/time-slots/${w.f.slot.id}`],

  ['GET /events', everyone(200)], ['GET /events/my/requests', [401, 403, 403, 200, 200, 403, 401]],
  ['GET /events/:id', everyone(200), w => `/events/${w.id}`], ['GET /events/:id/comments', everyone(200), w => `/events/${w.id}/comments`],
  ['GET /events/:id', [404, 404, 404, 200, 404, 200, 404], w => `/events/${w.hiddenEvent.id}`, undefined, 'hidden'],
  ['GET /events/:id/comments', [404, 404, 404, 200, 404, 200, 404], w => `/events/${w.hiddenEvent.id}/comments`, undefined, 'hidden'],
  ['POST /events/photos', [401, 403, 403, 400, 400, 403, 401], undefined, undefined, 'no picture; see photos.test.ts'],
  ['GET /events/:id/image', everyone(404), w => `/events/${w.id}/image`, undefined, 'none uploaded; see moderation.test.ts'],
  ['POST /events', [401, 403, 403, 201, 201, 403, 401], undefined, w => ({ locationId: w.rival.location.id, timeSlotId: w.f.slot.id, date: w.f.freeDate(5), capacity: 5, imageUrl: '/images/city-1.jpg' })],
  ['PATCH /events/:id', onlyOwner, w => `/events/${w.id}`, () => ({ title: 'Changed' })], ['PATCH /events/:id', [401, 403, 403, 200, 404, 403, 401], w => `/events/${w.hiddenEvent.id}`, () => ({ title: 'Changed' }), 'hidden'],
  ['POST /events/:id/cancel', onlyOwner, w => `/events/${w.id}/cancel`, () => ({ reason })],
  ['POST /events/:id/comments', signedIn(201), w => `/events/${w.id}/comments`, () => ({ content: 'Hello' })],
  ['POST /events/:id/comments', [401, 404, 404, 409, 404, 409, 401], w => `/events/${w.hiddenEvent.id}/comments`, () => ({ content: 'Hello' }), 'hidden'],
  ['DELETE /events/:id/comments/:commentId', [401, 200, 403, 403, 403, 403, 401], w => `/events/${w.id}/comments/${w.comment.id}`],

  ['GET /reservations/my', customers], ['GET /reservations/:id', [401, 200, 404, 403, 403, 403, 401], w => `/reservations/${w.held.id}`],
  ['POST /reservations', [401, 409, 201, 403, 403, 403, 401], undefined, w => ({ eventId: w.id, quantity: 1 }), 'the customer has a hold already'],
  ['POST /reservations', [401, 404, 404, 403, 403, 403, 401], undefined, w => ({ eventId: w.hiddenEvent.id, quantity: 1 }), 'hidden'],
  ['GET /tickets/my', customers], ['POST /tickets/purchase/:reservationId', [401, 200, 404, 403, 403, 403, 401], w => `/tickets/purchase/${w.held.id}`],

  ['GET /admin/events', onlyAdmin()], ['GET /admin/reservations', onlyAdmin()], ['GET /admin/purchases', onlyAdmin()], ['GET /admin/audit', onlyAdmin()],
  ['POST /admin/events/:id/cancel', onlyAdmin(), w => `/admin/events/${w.id}/cancel`, () => ({ reason })], ['POST /admin/events/:id/hide', onlyAdmin(), w => `/admin/events/${w.id}/hide`, () => ({ reason })],
  ['POST /admin/events/:id/restore', onlyAdmin(), w => `/admin/events/${w.hiddenEvent.id}/restore`, () => ({ reason })], ['PATCH /admin/events/:id/capacity', onlyAdmin(), w => `/admin/events/${w.id}/capacity`, () => ({ capacity: 8 })],
  ['POST /admin/comments/:id/hide', onlyAdmin(), w => `/admin/comments/${w.comment.id}/hide`, () => ({ reason })], ['POST /admin/comments/:id/restore', onlyAdmin(), w => `/admin/comments/${w.hiddenComment.id}/restore`, () => ({ reason })],
  ['POST /admin/tickets/:id/refund', onlyAdmin(), w => `/admin/tickets/${w.ticket.id}/refund`],
  ['PATCH /admin/users/:id/deactivate', onlyAdmin(), w => `/admin/users/${w.bystander.id}/deactivate`], ['PATCH /admin/users/:id/reactivate', onlyAdmin(), w => `/admin/users/${w.closedAccount.id}/reactivate`, () => ({ reason })],
];

/** Every route Express knows, such as "GET /events/:id". */
function routes(router: Router, prefix = ''): string[] {
  return (router.stack as any[]).flatMap(layer => {
    if (layer.route) return Object.keys(layer.route.methods).map(m => `${m.toUpperCase()} ${prefix}${layer.route.path === '/' ? '' : layer.route.path}`);
    if (layer.name !== 'router') return [];
    const at = /^\^\\\/([a-z-]+)\\\/\?/.exec(layer.regexp.source); assert.ok(at, `unreadable router path ${layer.regexp.source}`);
    return routes(layer.handle, `${prefix}/${at[1]}`);
  });
}

test('every route of the API is in the permission table', () => {
  const known = routes(apiRouter); assert.ok(known.length > 40, 'the routes were found');
  assert.deepEqual([...new Set(ROWS.map(r => r[0]))].sort(), known.sort());
});

const NAMES = ['visitor', 'customer', 'other customer', 'artist', 'other artist', 'administrator', 'deactivated'];
test('every kind of person gets exactly the access in the table, and a refused request changes nothing', async () => {
  for (const [route, expected, path, body, note] of ROWS) {
    const method = route.split(' ')[0]; const label = `${route} (${note ?? 'normal'})`;
    let w = await world(); let fresh = true;
    for (const [i, status] of expected.entries()) {
      const allowed = status < 300;
      if (allowed && method !== 'GET' && !fresh) w = await world();
      const before = allowed ? '' : await snapshot(w);
      const reply = await send(w.actors[i], method, path?.(w) ?? route.split(' ')[1], method === 'GET' ? undefined : body?.(w) ?? {});
      assert.equal(reply.status, status, `${label} as ${NAMES[i]}: ${JSON.stringify(reply.body)?.slice(0, 200)}`);
      if (!allowed) assert.equal(await snapshot(w), before, `${label} as ${NAMES[i]} changed something`);
      fresh = method === 'GET' || !allowed;
    }
  }
});

test('no endpoint returns withdrawn text to anyone, and hidden text reaches only its author and administrators', async () => {
  const w = await world(); const [gone, hidden] = ['WITHDRAWN-TEXT', 'HIDDEN-TEXT'];
  await prisma.eventComment.update({ where: { id: w.comment.id }, data: { content: gone } }); await prisma.eventComment.update({ where: { id: w.hiddenComment.id }, data: { content: hidden } });
  const both = await prisma.eventComment.create({ data: { eventId: w.id, userId: w.customer.id, content: gone, hiddenAt: new Date(), hiddenById: w.f.admin.id, hiddenReason: reason } });
  for (const { id } of [w.comment, both]) assert.ok(!JSON.stringify((await send(w.customer, 'DELETE', `/events/${w.id}/comments/${id}`)).body).includes(gone));
  let read = 0;
  for (const [i, who] of w.actors.entries()) for (const [route, , path] of ROWS.filter(r => r[0].startsWith('GET'))) {
    const text = JSON.stringify((await send(who, 'GET', path?.(w) ?? route.slice(4))).body); read++;
    assert.ok(!text.includes(gone), `${route} as ${NAMES[i]}`);
    if (![1, 5].includes(i)) assert.ok(!text.includes(hidden), `${route} as ${NAMES[i]}`);
  }
  assert.ok(read > 150); assert.ok((await prisma.eventComment.findMany({ where: { eventId: w.id } })).some(c => c.content === gone), 'the text itself is still stored');
  assert.ok(!JSON.stringify(await prisma.auditLog.findMany()).includes('-TEXT'));
});

test('extra fields in a request never set what only the server decides', async () => {
  const { f, rival, other, customer, id } = await world(); const then = '2001-01-01T00:00:00.000Z';
  const forged = { id: 'chosen', status: 'SOLD', userId: customer.id, artistId: rival.artist.id, hiddenAt: then, cancelledAt: then, createdAt: then, accountRestrictedAt: then, startsAt: then, expiresAt: '2099-01-01T00:00:00.000Z', role: 'ADMIN' };
  const posted = await send(f.artist, 'POST', '/events', { ...forged, locationId: f.location.id, timeSlotId: f.slot.id, date: f.freeDate(4), capacity: 5, imageUrl: '/images/city-1.jpg' });
  const event = await prisma.event.findUniqueOrThrow({ where: { id: posted.body.id } });
  assert.deepEqual([event.artistId, event.status, event.hiddenAt, event.accountRestrictedAt], [f.artist.id, 'APPROVED', null, null]); assert.ok(event.createdAt.getFullYear() > 2001 && event.id !== 'chosen');
  const held = await send(other, 'POST', '/reservations', { ...forged, eventId: id, quantity: 1 });
  const reservation = await prisma.reservation.findUniqueOrThrow({ where: { id: held.body.id } });
  assert.deepEqual([reservation.userId, reservation.status], [other.id, 'ACTIVE']); assert.ok(reservation.expiresAt.getTime() < Date.now() + 86_400_000);
  const said = await send(other, 'POST', `/events/${id}/comments`, { ...forged, content: 'x' });
  const comment = await prisma.eventComment.findUniqueOrThrow({ where: { id: said.body.id } }); assert.deepEqual([comment.userId, comment.hiddenAt], [other.id, null]);
  assert.equal((await send(f.admin, 'PATCH', `/locations/${f.location.id}`, { ...forged, maxCapacity: 95 })).body.id, f.location.id);
  assert.equal((await send(null, 'POST', '/auth/register', { email: 'x@example.invalid', name: 'x', password: 'Long-enough-1', role: 'ADMIN', isAdult: true, acceptsTerms: true })).status, 400, 'nobody signs up as an administrator');
  assert.deepEqual((await prisma.user.findMany({ where: { id: { in: [f.artist.id, other.id] } } })).map(u => u.role).sort(), ['ARTIST', 'USER']);
});

test('a role change applies to a hold made before it', async () => {
  const { customer, held } = await world(); await prisma.user.update({ where: { id: customer.id }, data: { role: 'ARTIST' } });
  assert.equal((await send(customer, 'POST', `/tickets/purchase/${held.id}`)).status, 403);
  assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: held.id } })).status, 'ACTIVE');
});
