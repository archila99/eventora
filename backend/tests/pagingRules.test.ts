import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { beyond, paging, toPage } from '../src/lib/paging.js';

const schema = z.object(paging(24)); const row = (id: string, time: string) => ({ id, time: new Date(time) });
const cursorAfter = (id: string, time: string) => toPage([row(id, time), row('zz', time)], 1, r => r.time, r => r).nextCursor!;

test('a page has at most the requested size, and a cursor only when there is more', () => {
  const rows = ['a', 'b', 'c'].map(id => row(id, '2027-01-01T10:00:00Z'));
  assert.deepEqual(toPage([], 2, r => (r as any).time, r => r), { items: [], nextCursor: null });
  assert.equal(toPage(rows.slice(0, 2), 2, r => r.time, r => r.id).nextCursor, null);
  const page = toPage(rows, 2, r => r.time, r => r.id); assert.deepEqual(page.items, ['a', 'b']);
  assert.deepEqual(schema.parse({ cursor: page.nextCursor }), { limit: 24, cursor: { at: rows[1].time, id: 'b' } });
});

test('page sizes from 1 to the maximum are accepted, and everything else is refused with the range', () => {
  for (const limit of ['1', '24', '100']) assert.equal(schema.parse({ limit }).limit, Number(limit));
  for (const limit of ['0', '101', '-1', '1.5', '1e2', '0x10', ' 5', '05', '', 'all', '99999999999999999999', ['5', '6'], null]) {
    assert.equal(schema.safeParse({ limit }).success, false, String(limit));
  }
  assert.equal(schema.safeParse({ limit: '101' }).error!.issues[0].message, 'Use a number from 1 to 100');
});

test('only cursors made by the server are accepted, in exactly one spelling', () => {
  const good = cursorAfter('cabc123', '2027-01-01T10:00:00.123Z'); assert.equal(schema.safeParse({ cursor: good }).success, true);
  const make = (text: string) => Buffer.from(text).toString('base64url');
  for (const cursor of ['', 'x', good + '=', good + 'A', good.slice(1), ' ' + good, make('2027-01-01T10:00:00.123Z'), make('2027-02-30T10:00:00.000Z a'), make('2027-01-01 a'), make('2027-01-01T10:00:00.123Z a b'),
    make("2027-01-01T10:00:00.123Z ' OR 1=1"), make('2027-01-01T10:00:00.123Z ' + 'x'.repeat(101)), make('2027-01-01T10:00:00.123Z é'), '%00', [good, good]]) {
    assert.equal(schema.safeParse({ cursor }).success, false, String(cursor));
  }
});

test('the next page starts after the last record, also between equal times', () => {
  const at = new Date('2027-01-01'); const where = { status: 'x' }; assert.equal(beyond(where, 'startsAt', 'asc'), where);
  assert.deepEqual(beyond(where, 'startsAt', 'asc', { at, id: 'b' }), { AND: [where, { startsAt: { gte: at }, OR: [{ startsAt: { gt: at } }, { startsAt: at, id: { gt: 'b' } }] }] });
  assert.deepEqual(beyond(where, 'createdAt', 'desc', { at, id: 'b' }), { AND: [where, { createdAt: { lte: at }, OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: 'b' } }] }] });
});
