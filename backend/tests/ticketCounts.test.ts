import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ticketCounts } from '../src/lib/ticketCounts.js';

type Group = { eventId: string; status: string; _count: number };
/** The previous way: search the whole list for every number. Slow, but obviously right. */
const search = (rows: Group[]) => (id: string) => {
  const count = (status: string) => rows.find(r => r.eventId === id && r.status === status)?._count ?? 0;
  return { reserved: count('RESERVED'), sold: count('SOLD'), refunded: count('REFUNDED') };
};

test('ticket totals ignore ended holds, and an event without tickets counts zero', () => {
  const counts = ticketCounts([{ eventId: 'a', status: 'SOLD', _count: 3 }, { eventId: 'a', status: 'RESERVED', _count: 1 }, { eventId: 'a', status: 'EXPIRED', _count: 9 },
    { eventId: 'b', status: 'REFUNDED', _count: 2 }, { eventId: 'c', status: 'CANCELLED', _count: 4 }]);
  assert.deepEqual(['a', 'b', 'c', 'none'].map(counts), [{ reserved: 1, sold: 3, refunded: 0 }, { reserved: 0, sold: 0, refunded: 2 }, { reserved: 0, sold: 0, refunded: 0 }, { reserved: 0, sold: 0, refunded: 0 }]);
  counts('none').sold = 5; assert.equal(counts('none').sold, 0, 'nobody can change the zero that others get');
  for (const name of ['__proto__', 'constructor', 'toString']) assert.equal(ticketCounts([{ eventId: name, status: name, _count: 1 }, { eventId: name, status: 'SOLD', _count: 2 }])(name).sold, 2);
});

test('ticket totals equal those of the previous algorithm, whatever the order of the rows', () => {
  let seed = 7; const random = (n: number) => (seed = seed * 48271 % 2147483647) % n;
  for (let round = 0; round < 200; round++) {
    const rows: Group[] = [];
    for (let e = 0; e < 30; e++) for (const status of ['RESERVED', 'SOLD', 'REFUNDED', 'EXPIRED', 'CANCELLED']) if (random(3)) rows.splice(random(rows.length + 1), 0, { eventId: `e${e}`, status, _count: 1 + random(500) });
    const [now, before] = [ticketCounts(rows), search(rows)];
    for (let e = 0; e < 32; e++) assert.deepEqual(now(`e${e}`), before(`e${e}`));
  }
});
