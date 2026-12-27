import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config/env.js';
import { eventTimes } from '../src/lib/eventTime.js';
import { prisma } from '../src/lib/prisma.js';
import { auditCount, make, overlap, send, setClock, signIn, useApi, withFailingAudit } from './harness.js';

useApi();
type F = Awaited<ReturnType<typeof make>>;
const post = (f: F, changes: object = {}) => ({ locationId: f.location.id, timeSlotId: f.slot.id, date: f.freeDate(1), capacity: 5, imageUrl: '/images/city-1.jpg', ...changes });
const publish = (f: F, changes: object = {}, who = f.artist) => send(who, 'POST', '/events', post(f, changes));
const statuses = async (work: Promise<Array<{ status: number }>>) => (await work).map(r => r.status);
/** A slot that is removed again with its fixture's events. */
async function withSlot(f: F, startTime: string, endTime: string, work: (id: string) => Promise<void>) {
  const { id } = await prisma.timeSlot.create({ data: { name: f.prefix, startTime, endTime } });
  try { await work(id); } finally {
    const event = { timeSlotId: id }; await prisma.ticket.deleteMany({ where: { event } }); await prisma.reservation.deleteMany({ where: { event } });
    await prisma.event.deleteMany({ where: event }); await prisma.auditLog.deleteMany({ where: { entityId: id } }); await prisma.timeSlot.delete({ where: { id } }); }
}

test('impossible dates, times and filters are refused with a clear answer', async () => {
  const f = await make();
  for (const date of ['2027-02-30', '2027-13-01', '2027-00-10', '2027-2-3', 'tomorrow', '', 5, null]) assert.equal((await publish(f, { date })).status, 400, String(date));
  for (const [startTime, endTime] of [['25:00', '26:00'], ['10:60', '11:00'], ['9:00', '10:00'], ['10:00', '10:00'], ['', '10:00']]) {
    assert.equal((await send(f.admin, 'POST', '/time-slots', { name: f.prefix, startTime, endTime })).status, 400, startTime);
  }
  for (const maxCapacity of [0, -1, 1.5, 3_000_000_000, '5']) assert.equal((await send(f.admin, 'POST', '/locations', { name: f.prefix, maxCapacity })).status, 400);
  for (const name of ['', '   ', 'x'.repeat(101)]) assert.equal((await send(f.admin, 'POST', '/locations', { name, maxCapacity: 5 })).status, 400);
  for (const capacity of [0, -1, 1.5, 101, 3_000_000_000, null]) assert.equal((await publish(f, { capacity })).status, 400, String(capacity));
  for (const query of ['date=2027-02-30', 'fromDate=x', 'status=HIDDEN', 'date=2027-01-01&date=2027-01-02']) assert.equal((await send(null, 'GET', `/events?${query}`)).status, 400, query);
  for (const query of ['', 'date=&fromDate=', `date=${f.event.date}&fromDate=${f.event.date}`]) assert.equal((await send(null, 'GET', `/events?${query}`)).status, 200, query);
  for (const path of ['/admin/audit?entityId=a&entityId=b', '/admin/reservations?eventId=a&eventId=b', '/admin/purchases?eventId=a&eventId=b']) assert.equal((await send(f.admin, 'GET', path)).status, 400, path);
  assert.equal((await publish(f, { title: 'x'.repeat(101) })).status, 400); assert.equal((await publish(f, { description: 'x'.repeat(2001) })).status, 400);
  assert.equal((await publish(f, { imageUrl: 'https://elsewhere.example/x.svg' })).status, 400);
});

test('wrong input is refused with the same readable messages everywhere, and limits count characters as browsers do', async () => {
  const f = await make(); const [customer] = f.attendees; const eventId = f.event.id; const emoji = (n: number) => '😀'.repeat(n);
  const refused = async (who: { id: string } | null, method: string, path: string, body: object, expected: RegExp) => {
    const reply = await send(who, method, path, body); assert.equal(reply.status, 400, `${path} ${JSON.stringify(body)}`); assert.match(reply.body.error, expected);
  };
  for (const [body, expected] of [[{}, /^eventId: Required/], [{ eventId, quantity: 'x' }, /^quantity: Expected number/], [{ eventId, quantity: 1.5 }, /^quantity: Expected integer/],
    [{ eventId, quantity: 0 }, /^quantity: Number must be greater than or equal to 1/], [{ eventId, quantity: 3 }, /^quantity: Number must be less than or equal to 2/]] as const) await refused(customer, 'POST', '/reservations', body, expected);
  await refused(f.artist, 'POST', '/events', post(f, { title: emoji(51) }), /^title: String must contain at most 100/);
  await refused(f.artist, 'PATCH', `/events/${eventId}`, { description: emoji(1001) }, /Only the title/);
  await refused(customer, 'POST', `/events/${eventId}/comments`, { content: emoji(251) }, /^content: String must contain at most 500/);
  await refused(f.admin, 'POST', '/locations', { name: emoji(51), maxCapacity: 5 }, /^name: String must contain at most 100/);
  await refused(f.admin, 'POST', '/time-slots', { name: emoji(51), startTime: '10:00', endTime: '11:00' }, /^name: String must contain at most 100/);
  assert.equal((await send(f.artist, 'PATCH', `/events/${eventId}`, { title: emoji(50) })).status, 200);
  const bad = await send(null, 'POST', '/auth/register', { email: 'x', password: 1, name: emoji(51), role: 'ADMIN', isAdult: true, acceptsTerms: true }); assert.equal(bad.status, 400);
  assert.deepEqual(bad.body.error, { formErrors: [], fieldErrors: { email: ['Invalid email'], password: ['Expected string, received number'],
    name: ['String must contain at most 100 character(s)'], role: ["Invalid enum value. Expected 'USER' | 'ARTIST', received 'ADMIN'"] } });
  assert.equal(await prisma.reservation.count({ where: { eventId } }), 0);
});

test('events must start in the future, by the UK clock, and not too far ahead', async () => {
  const f = await make(); const { startsAt } = eventTimes(f.freeDate(1), '13:00', '17:00');
  setClock(startsAt); assert.equal((await publish(f)).status, 400);
  setClock(new Date(startsAt.getTime() - 1)); assert.equal((await publish(f)).status, 201);
  const ahead = eventTimes(f.freeDate(2), '13:00', '17:00').startsAt.getTime() - config.limits.daysAhead * 86_400_000;
  setClock(new Date(ahead - 1)); assert.equal((await publish(f, { date: f.freeDate(2) })).status, 400);
  setClock(new Date(ahead)); assert.equal((await publish(f, { date: f.freeDate(2) })).status, 201);
});

test('an artist cannot be in two places at once, whatever the slot or venue', async () => {
  const f = await make(); const other = await make();
  await send(other.artist, 'POST', `/events/${other.event.id}/cancel`, { reason: 'Leaves the venue free' });
  await withSlot(f, '16:00', '18:00', async late => { await withSlot(f, '17:00', '19:00', async next => {
    const there = { locationId: other.location.id, date: f.event.date };
    for (const timeSlotId of [f.slot.id, other.slot.id, late]) {
      const refused = await publish(f, { ...there, timeSlotId }); assert.equal(refused.status, 409); assert.match(refused.body.error, /already have an event/);
    }
    assert.equal((await publish(f, { ...there, timeSlotId: next })).status, 201, 'one can follow the other directly');
    // Two posts at the same moment for different venues.
    for (const day of [1, 2, 3, 4]) {
      const replies = await Promise.all([publish(f, { date: f.freeDate(day) }), publish(f, { date: f.freeDate(day), locationId: other.location.id, timeSlotId: late })]);
      assert.deepEqual(replies.map(r => r.status).sort(), [201, 409]);
    }
    // The database refuses it as well, without any help from the application.
    const day = f.freeDate(1); const taken = await prisma.event.findFirstOrThrow({ where: { artistId: f.artist.id, date: day } });
    const elsewhere = taken.locationId === f.location.id ? other.location.id : f.location.id;
    await assert.rejects(prisma.event.create({ data: { artistId: f.artist.id, locationId: elsewhere, timeSlotId: late, date: day, capacity: 1, startsAt: taken.startsAt, endsAt: taken.endsAt } }), /Event_artist_free/);
  }); });
  // An evening that runs past midnight still blocks the next morning.
  await withSlot(f, '22:00', '02:00', async night => { await withSlot(f, '01:00', '03:00', async early => {
    assert.equal((await publish(f, { date: f.freeDate(6), timeSlotId: night })).status, 201);
    assert.equal((await publish(f, { date: f.freeDate(7), timeSlotId: early, locationId: other.location.id })).status, 409);
  }); });
  await send(f.artist, 'POST', `/events/${f.event.id}/cancel`, { reason: 'Moved' });
  assert.equal((await publish(f, { date: f.event.date, locationId: other.location.id })).status, 201, 'a cancelled event does not count');
});

test('a venue cannot hold two events whose slots overlap, whoever posts them', async () => {
  const f = await make(); const rival = await make();
  await withSlot(f, '16:59', '18:00', async overlapping => { await withSlot(f, '17:00', '18:00', async following => {
    const refused = await publish(f, { date: f.event.date, timeSlotId: overlapping }, rival.artist); assert.equal(refused.status, 409); // the rival has an event then as well
    await send(rival.artist, 'POST', `/events/${rival.event.id}/cancel`, { reason: 'Free to play elsewhere' });
    const taken = await publish(f, { date: f.event.date, timeSlotId: overlapping }, rival.artist); assert.equal(taken.status, 409); assert.match(taken.body.error, /location is already taken/);
    assert.equal((await publish(f, { date: f.event.date, timeSlotId: following }, rival.artist)).status, 201);
    await assert.rejects(prisma.event.create({ data: { artistId: rival.artist.id, locationId: f.location.id, timeSlotId: overlapping, date: f.event.date, capacity: 1, ...eventTimes(f.event.date, '16:59', '17:00') } }), /Event_venue_free/);
  }); });
});

test('publishing and booking follow the UK clock through both time changes', async () => {
  const f = await make(10, 4); setClock(new Date('2027-01-15T12:00:00Z'));
  await withSlot(f, '01:30', '03:00', async night => {
    // 28 March 2027: 01:30 does not exist.
    const skipped = await publish(f, { date: '2027-03-28', timeSlotId: night }); assert.equal(skipped.status, 400); assert.match(skipped.body.error, /clocks change/);
    // 31 October 2027: 01:30 comes twice, at 00:30 and 01:30 UTC. The first one is the start.
    const posted = await publish(f, { date: '2027-10-31', timeSlotId: night }); assert.equal(posted.status, 201);
    assert.deepEqual([posted.body.startsAt, posted.body.endsAt], ['2027-10-31T00:30:00.000Z', '2027-10-31T03:00:00.000Z']);
    const reserve = async (i: number, now: string) => { setClock(new Date(now)); return send(f.attendees[i], 'POST', '/reservations', { eventId: posted.body.id, quantity: 1 }); };
    const early = await reserve(0, '2027-10-31T00:29:59.999Z'); assert.equal(early.status, 201); assert.equal(early.body.expiresAt, posted.body.startsAt);
    for (const [i, now] of [[1, '2027-10-31T00:30:00.000Z'], [2, '2027-10-31T00:30:00.001Z'], [3, '2027-10-31T01:30:00.000Z']] as const) assert.equal((await reserve(i, now)).status, 409, now);
    setClock(new Date(posted.body.startsAt)); assert.equal((await send(f.attendees[0], 'POST', `/tickets/purchase/${early.body.id}`)).status, 409);
    // In summer the UK is an hour ahead of UTC.
    setClock(new Date('2027-01-15T12:00:00Z'));
    assert.equal((await publish(f, { date: '2027-07-10' })).body.startsAt, '2027-07-10T12:00:00.000Z');
  });
});

test('venue and slot changes cannot rewrite what people already booked', async () => {
  const f = await make(10); const venue = `/locations/${f.location.id}`; const slot = `/time-slots/${f.slot.id}`;
  const change = async (path: string, body: object) => (await send(f.admin, 'PATCH', path, body)).status;
  const seen = async () => { const { location, timeSlot, startsAt } = (await send(null, 'GET', `/events/${f.event.id}`)).body; return { location: location.name, timeSlot, startsAt }; };
  const before = await seen();
  for (const body of [{ name: 'Elsewhere' }, { maxCapacity: 9 }, { name: 'Elsewhere', maxCapacity: 50 }]) assert.equal(await change(venue, body), 409);
  for (const body of [{ name: 'Later' }, { startTime: '14:00' }, { endTime: '18:00' }]) assert.equal(await change(slot, body), 409);
  assert.equal(await change(venue, { maxCapacity: 10 }), 200); assert.equal(await change(venue, { name: f.prefix }), 200, 'the same name is no change');
  for (const path of [venue, slot]) assert.equal((await send(f.admin, 'DELETE', path)).status, 204);
  assert.deepEqual(await seen(), before);
  assert.equal((await send(f.attendees[0], 'POST', '/reservations', { eventId: f.event.id, quantity: 1 })).status, 201, 'closing a venue only stops new events');
  // Once cancelled, an event no longer limits the capacity, but its ticket history still shows the names.
  await send(f.artist, 'POST', `/events/${f.event.id}/cancel`, { reason: 'Moved' });
  assert.equal(await change(venue, { maxCapacity: 1 }), 200); assert.equal(await change(venue, { name: 'Elsewhere' }), 409); assert.equal(await change(slot, { startTime: '14:00' }), 409);
  await withSlot(f, '10:00', '11:00', async id => {
    assert.equal(await change(`/time-slots/${id}`, { endTime: '10:00' }), 400); assert.equal(await change(`/time-slots/${id}`, { endTime: '12:00' }), 200, 'unused slots can change');
  });
});

test('a venue change and a post at the same moment respect each other', async () => {
  const f = await make(5); const venue = `/locations/${f.location.id}`; const big = () => publish(f, { capacity: 100 }); const shrink = () => send(f.admin, 'PATCH', venue, { maxCapacity: 50 });
  assert.deepEqual(await statuses(overlap(big, shrink)), [201, 409]);
  const g = await make(5); const v = `/locations/${g.location.id}`;
  assert.deepEqual(await statuses(overlap(() => send(g.admin, 'PATCH', v, { maxCapacity: 50 }), () => publish(g, { capacity: 100 }))), [200, 400]);
  await withSlot(f, '10:00', '11:00', async id => {
    assert.deepEqual(await statuses(overlap(() => publish(f, { date: f.freeDate(3), timeSlotId: id }), () => send(f.admin, 'PATCH', `/time-slots/${id}`, { startTime: '09:00' }))), [201, 409]);
  });
});

test('venues and slots that are no longer offered are only for administrators', async () => {
  const f = await make(); const paths = [`/locations/${f.location.id}`, `/time-slots/${f.slot.id}`];
  for (const path of paths) { assert.equal((await send(null, 'GET', path)).status, 200); await send(f.admin, 'DELETE', path); }
  for (const path of paths) for (const [who, status] of [[null, 404], [f.attendees[0], 404], [f.artist, 404], [f.admin, 200]] as const) assert.equal((await send(who, 'GET', path)).status, status);
  for (const path of ['/locations', '/time-slots']) assert.ok(!(await send(null, 'GET', path)).body.some((x: any) => [f.location.id, f.slot.id].includes(x.id)));
});

test('publishing limits hold, also for simultaneous posts, and cancelling does not reset them', async () => {
  const { limits } = config; const f = await make(); const other = await make();
  // The fixture's event counts as one posted today.
  const replies = await Promise.all(Array.from({ length: limits.newEventsPerDay + 3 }, (_, i) => publish(f, { date: f.freeDate(i + 1) })));
  const codes = replies.map(r => r.status); const made = codes.filter(c => c === 201).length;
  assert.equal(made + codes.filter(c => c === 429 || c === 503).length, codes.length); assert.ok(made <= limits.newEventsPerDay - 1);
  for (let day = 30; await prisma.event.count({ where: { artistId: f.artist.id } }) < limits.newEventsPerDay; day++) assert.equal((await publish(f, { date: f.freeDate(day) })).status, 201);
  const mine = await prisma.event.findMany({ where: { artistId: f.artist.id } });
  assert.equal((await send(f.artist, 'POST', `/events/${mine[1].id}/cancel`, { reason: 'Making room' })).status, 200);
  const refused = await publish(f, { date: f.freeDate(50) }); assert.equal(refused.status, 429); assert.match(refused.body.error, /24 hours/);

  // Older posts no longer count for the day, but still fill the venue and the artist's calendar.
  const old = { createdAt: new Date(Date.now() - 2 * 86_400_000) };
  await prisma.event.updateMany({ where: { artistId: f.artist.id }, data: old });
  assert.equal((await publish(f, { date: f.freeDate(50) })).status, 201, 'the cancelled one freed a place');
  const full = await publish(f, { date: f.freeDate(51) }); assert.equal(full.status, 409); assert.match(full.body.error, /at one venue/);
  await prisma.event.createMany({ data: Array.from({ length: limits.upcomingEvents - limits.upcomingEventsPerVenue }, (_, i) => {
    const date = f.freeDate(60 + i); return { ...old, artistId: f.artist.id, locationId: other.location.id, timeSlotId: f.slot.id, date, capacity: 1, ...eventTimes(date, '13:00', '17:00') };
  }) });
  const third = await make(); const total = await publish(f, { date: f.freeDate(90), locationId: third.location.id }); assert.equal(total.status, 409); assert.match(total.body.error, /upcoming events$/);
  assert.equal((await publish(other, { date: f.freeDate(50) })).status, 201, 'other artists are not affected');
});

test('comments and replies share one limit, which parallel requests cannot pass', async () => {
  const f = await make(); const [writer, reader] = f.attendees; const path = `/events/${f.event.id}/comments`;
  const parentId = (await send(reader, 'POST', path, { content: 'parent' })).body.id; const max = config.limits.commentsPer10Minutes;
  const replies = await Promise.all(Array.from({ length: max + 5 }, (_, i) => send(writer, 'POST', path, { content: 'hi', ...(i % 2 && { parentId }) })));
  assert.equal(await prisma.eventComment.count({ where: { userId: writer.id } }), max); assert.equal(replies.filter(r => r.status === 429).length, 5);
  await signIn(writer); assert.equal((await send(writer, 'POST', path, { content: 'x' })).status, 429, 'a new login does not help');
  assert.equal((await send(reader, 'POST', path, { content: 'x' })).status, 201);
});

test('each change has exactly one audit record, and none survives without it', async () => {
  const f = await make(); const { id } = f.event;
  for (const [who, method, path, body, action] of [
    [f.artist, 'PATCH', `/events/${id}`, { title: 'New' }, 'EVENT_EDITED'], [f.admin, 'PATCH', `/admin/events/${id}/capacity`, { capacity: 9 }, 'EVENT_CAPACITY_OVERRIDE'],
    [f.admin, 'POST', `/admin/events/${id}/hide`, { reason: 'Testing' }, 'EVENT_HIDDEN'], [f.admin, 'POST', `/admin/events/${id}/restore`, { reason: 'Testing' }, 'EVENT_RESTORED'],
    [f.artist, 'POST', `/events/${id}/cancel`, { reason: 'Testing' }, 'EVENT_CANCELLED'],
  ] as const) {
    const before = await prisma.event.findUniqueOrThrow({ where: { id } });
    await withFailingAudit(async () => assert.equal((await send(who, method, path, body)).status, 500, action));
    assert.deepEqual(await prisma.event.findUniqueOrThrow({ where: { id } }), before, action);
    assert.equal((await send(who, method, path, body)).status, 200, action); assert.equal(await auditCount(action, id), 1);
  }
});
