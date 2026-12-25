import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { parseReason } from '../src/lib/reason.js';
import { characters, problem } from '../src/lib/validation.js';

const message = (schema: z.ZodType, value: unknown) => { const { error } = schema.safeParse(value); return error ? problem(error) : null; };

test('validation messages are plain sentences that name the field', () => {
  const schema = z.object({ name: z.string().check(characters(1, 3)), size: z.number().positive().max(5).int(), on: z.boolean(), role: z.enum(['A', 'B']) });
  const good = { name: 'abc', size: 5, on: true, role: 'A' };
  assert.equal(message(schema, good), null);
  for (const [change, expected] of [
    [{ name: undefined }, 'name: Required'], [{ name: null }, 'name: Expected string, received null'], [{ name: [] }, 'name: Expected string, received array'],
    [{ name: '' }, 'name: String must contain at least 1 character(s)'], [{ name: 'abcd' }, 'name: String must contain at most 3 character(s)'],
    [{ size: '5' }, 'size: Expected number, received string'], [{ size: 1.5 }, 'size: Expected integer, received float'], [{ size: Infinity }, 'size: Expected a finite number'],
    [{ size: 0 }, 'size: Number must be greater than 0'], [{ size: 1e16 }, 'size: Number must be less than or equal to 5'], [{ on: 1 }, 'on: Expected boolean, received number'],
    [{ role: undefined }, 'role: Required'], [{ role: 'C' }, "role: Invalid enum value. Expected 'A' | 'B', received 'C'"], [{ role: 1 }, "role: Expected 'A' | 'B', received number"],
  ] as const) assert.equal(message(schema, { ...good, ...change }), expected);
  assert.equal(message(schema, null), 'Expected object, received null');
  assert.equal(message(z.string().email(), 'x'), 'Invalid email');
});

test('length limits count an emoji as two characters, as browsers do', () => {
  const limited = z.string().trim().check(characters(4, 10));
  for (const [text, allowed] of [['😀😀', true], ['😀', false], ['😀'.repeat(5), true], ['😀'.repeat(6), false], ['é'.repeat(10), true], ['é'.repeat(11), false], ['   abc   ', false], ['  abcd  ', true]] as const) {
    assert.equal(limited.safeParse(text).success, allowed, text);
  }
  assert.equal(parseReason({ reason: ' 😀😀😀 ' }), '😀😀😀');
  for (const reason of ['😀😀', 'four', 'x'.repeat(501), '😀'.repeat(251), undefined, 12345, ['a long reason']]) assert.throws(() => parseReason({ reason }), /5 to 500 characters/);
});
