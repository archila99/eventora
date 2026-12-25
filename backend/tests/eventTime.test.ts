import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLOCK_TIME, eventTimes, isCalendarDate, ukInstant } from '../src/lib/eventTime.js';

const iso = (date: string, time: string) => ukInstant(date, time)?.toISOString() ?? null;

test('only dates and times that exist are accepted', () => {
  for (const date of ['2028-02-29', '2027-12-31']) assert.equal(isCalendarDate(date), true, date);
  for (const date of ['2027-02-29', '2099-13-45', '2027-04-31', '2027-1-01', '0', '', '2027-01-01T00:00']) assert.equal(isCalendarDate(date), false, date);
  for (const time of ['00:00', '23:59']) assert.match(time, CLOCK_TIME);
  for (const time of ['24:00', '99:99', '12:60', '9:00', '']) assert.doesNotMatch(time, CLOCK_TIME);
});

test('UK times become the right instant in winter, in summer and when the clocks change', () => {
  assert.equal(iso('2027-01-15', '19:30'), '2027-01-15T19:30:00.000Z');
  assert.equal(iso('2027-07-15', '19:30'), '2027-07-15T18:30:00.000Z');
  // 28 March 2027: 00:59 is followed by 02:00.
  assert.equal(iso('2027-03-28', '00:59'), '2027-03-28T00:59:00.000Z');
  assert.equal(iso('2027-03-28', '01:30'), null);
  assert.equal(iso('2027-03-28', '02:00'), '2027-03-28T01:00:00.000Z');
  // 31 October 2027: 01:00 to 01:59 happens twice. The first one counts.
  assert.equal(iso('2027-10-31', '01:30'), '2027-10-31T00:30:00.000Z');
  assert.equal(iso('2027-10-31', '02:00'), '2027-10-31T02:00:00.000Z');
});

test('events can run past midnight, and impossible ones are refused with a reason', () => {
  const night = eventTimes('2027-12-31', '22:00', '02:00');
  assert.deepEqual([night.startsAt.toISOString(), night.endsAt.toISOString()], ['2027-12-31T22:00:00.000Z', '2028-01-01T02:00:00.000Z']);
  assert.throws(() => eventTimes('2027-02-30', '10:00', '11:00'), { status: 400, message: /date does not exist/ });
  assert.throws(() => eventTimes('2027-03-28', '01:15', '03:00'), { status: 400, message: /clocks change/ });
  assert.throws(() => eventTimes('2027-03-27', '22:00', '01:30'), { status: 400, message: /clocks change/ });
});
