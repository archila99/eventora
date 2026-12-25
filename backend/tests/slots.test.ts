import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventTimes } from '../src/lib/eventTime.js';
import { prisma } from '../src/lib/prisma.js';
import { make, send, setClock, useApi } from './harness.js';
import { dateIn } from './helpers.js';

useApi();
type F = Awaited<ReturnType<typeof make>>;
const slots = async (f: F, date: string, who = f.artist, locationId = f.location.id) => { const r = await send(who, 'GET', `/time-slots/available?locationId=${locationId}&date=${date}`); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body as Array<{ id: string; available: boolean; reason: string | null }>; };
const reasonFor = async (f: F, date: string, slot = f.slot.id, who = f.artist, locationId = f.location.id) => { const s = (await slots(f, date, who, locationId)).find(s => s.id === slot)!; assert.equal(s.available, s.reason === null); return s.reason; };
const publish = (f: F, date: string, slot = f.slot.id, more = {}, who = f.artist, locationId = f.location.id) => send(who, 'POST', '/events', { locationId, timeSlotId: slot, date, capacity: 5, imageUrl: '/images/city-1.jpg', ...more });

test('a slot is offered exactly when publishing would accept it', async () => {
  const f = await make(5, 0); const rival = await make(5, 0); const day = f.event.date; const next = f.freeDate(1);
  const slot = (startTime: string, endTime: string) => prisma.timeSlot.create({ data: { name: f.prefix, startTime, endTime } });
  const [touching, overlapping, night] = [await slot('17:00', '19:00'), await slot('16:59', '18:00'), await slot('23:00', '02:00')];
  try {
    assert.equal(await reasonFor(f, day), 'You have an event at this time'); assert.equal(await reasonFor(f, day, overlapping.id), 'You have an event at this time'); assert.equal(await reasonFor(f, day, touching.id), null);
    // The rival sees that the venue is taken, not by whom, also when the event there is hidden.
    await send(f.admin, 'POST', `/admin/events/${f.event.id}/hide`, { reason: 'Slot test' });
    assert.equal(await reasonFor(f, rival.freeDate(1), f.slot.id, rival.artist), null);
    const [there] = [await slots(f, day, rival.artist)].map(all => all.find(s => s.id === f.slot.id)!); assert.deepEqual(Object.keys(there).sort(), ['available', 'endTime', 'id', 'name', 'reason', 'startTime']); assert.ok(!JSON.stringify(there).includes(f.event.id));
    // Each answer agrees with what happens on publishing.
    for (const [date, id] of [[day, touching.id], [day, overlapping.id], [next, night.id], [next, f.slot.id], [next, overlapping.id]]) {
      const offered = await reasonFor(f, date, id) === null; const reply = await publish(f, date, id); assert.equal(reply.status, offered ? 201 : 409, `${date} ${id} ${JSON.stringify(reply.body)}`); if (!offered) assert.equal(reply.body.field, 'timeSlotId');
    }
    const early = await slot('01:00', '03:00'); assert.equal(await reasonFor(f, f.freeDate(2), early.id), 'You have an event at this time', 'the night before lasts until 02:00');
    await prisma.event.updateMany({ where: { artistId: f.artist.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: f.artist.id, cancellationReason: 'Slot test' } }); assert.equal(await reasonFor(f, f.freeDate(2), early.id), null, 'cancelled events free their time');
    await prisma.timeSlot.update({ where: { id: touching.id }, data: { isActive: false } }); assert.ok(!(await slots(f, day)).some(s => s.id === touching.id));
  } finally { await prisma.event.deleteMany({ where: { artistId: f.artist.id, id: { not: f.event.id } } }); await prisma.timeSlot.deleteMany({ where: { name: f.prefix, id: { not: f.slot.id } } }); }
});

test('past, too distant and skipped times are explained, in UK time', async () => {
  const f = await make(5, 0); const day = f.freeDate(3); const { startsAt } = eventTimes(day, '13:00', '17:00');
  setClock(new Date(startsAt.getTime() - 1000)); assert.equal(await reasonFor(f, day), null); setClock(startsAt); assert.equal(await reasonFor(f, day), 'This time has passed'); setClock(undefined);
  assert.equal(await reasonFor(f, dateIn(-1)), 'This time has passed'); assert.equal(await reasonFor(f, dateIn(400)), 'More than 365 days ahead');
  const gap = await prisma.timeSlot.create({ data: { name: f.prefix, startTime: '01:30', endTime: '04:00' } });
  try { setClock(new Date('2027-01-10T00:00:00Z')); assert.equal(await reasonFor(f, '2027-03-28', gap.id), 'The clocks change that night'); assert.equal(await reasonFor(f, '2027-03-27', gap.id), null); }
  finally { setClock(undefined); await prisma.timeSlot.delete({ where: { id: gap.id } }); }
});

test('refusals name the field they are about, and invalid values never create an event', async () => {
  const f = await make(5, 0); const day = f.freeDate(1); const count = () => prisma.event.count({ where: { artistId: f.artist.id } });
  for (const [more, status, field] of [[{ locationId: 'none' }, 400, 'locationId'], [{ timeSlotId: 'none' }, 400, 'timeSlotId'], [{ capacity: 101 }, 400, 'capacity'], [{ imageUrl: 'https://example.invalid/x.jpg' }, 400, 'imageUrl'], [{ date: dateIn(-2) }, 400, 'timeSlotId'], [{ date: dateIn(400) }, 400, 'date'], [{ date: f.event.date }, 409, 'timeSlotId']] as const) {
    const reply = await publish(f, day, f.slot.id, more); assert.deepEqual([reply.status, reply.body.field], [status, field], JSON.stringify(reply.body));
  }
  for (const more of [{ capacity: 0 }, { capacity: -5 }, { capacity: 1.5 }, { capacity: '5' }, { capacity: 1e21 }, { date: '2027-02-30' }, { title: 'x'.repeat(101) }, { description: 'x'.repeat(2001) }, { locationId: undefined }, { imageUrl: undefined }]) assert.equal((await publish(f, day, f.slot.id, more)).status, 400, JSON.stringify(more));
  assert.equal(await count(), 1); assert.equal((await publish(f, day)).status, 201); assert.equal((await publish(f, day)).status, 409, 'sent twice'); assert.equal(await count(), 2);
  await prisma.location.update({ where: { id: f.location.id }, data: { isActive: false } }); assert.equal((await send(f.artist, 'GET', `/time-slots/available?locationId=${f.location.id}&date=${day}`)).status, 400);
  for (const query of ['', `locationId=${f.location.id}`, `locationId=${f.location.id}&date=soon`, `locationId=&date=${day}`]) assert.equal((await send(f.artist, 'GET', `/time-slots/available?${query}`)).status, 400, query);
});
