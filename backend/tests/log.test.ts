import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { withLimits } from '../src/lib/databaseUrl.js';
import { currentRequest, describe, log, logFor } from '../src/lib/log.js';

const original = { log: console.log, warn: console.warn, error: console.error };
/** What `work` writes, in the format of this environment. */
function written(environment: string, work: () => void): string[] {
  const lines: string[] = []; logFor(environment);
  for (const name of ['log', 'warn', 'error'] as const) console[name] = (line: string) => { lines.push(line); };
  try { work(); } finally { Object.assign(console, original); }
  return lines;
}
afterEach(() => logFor('test'));

test('production writes one JSON object per line, with the ID of the request it belongs to', () => {
  const lines = written('production', () => currentRequest.run({ requestId: 'r1' }, () => log('warn', 'something', { count: 2, text: 'two\nlines', none: undefined })));
  assert.equal(lines.length, 1); assert.ok(!lines[0].includes('\n')); const { time, ...entry } = JSON.parse(lines[0]);
  assert.deepEqual(entry, { level: 'warn', event: 'something', requestId: 'r1', count: 2, text: 'two\nlines' }); assert.ok(!Number.isNaN(Date.parse(time)));
  assert.deepEqual(written('development', () => log('info', 'started', { port: 3001, none: undefined })), ['[started] port=3001']); assert.deepEqual(written('test', () => log('info', 'started')), []);
});

test('errors are described without the database row that they quote', () => {
  const hash = '$2b$12$hash'; const rows = [`ConnectorError(PostgresError { code: "23514", message: "violates check", severity: "ERROR", detail: Some("Failing row contains (a, \\"x\\", ${hash})."), column: None })`,
    `Raw query failed. Message: ERROR: violates check\nDETAIL: Failing row contains (a, ${hash}).`];
  for (const text of rows) {
    const said = describe(new Error(text)); assert.ok(!JSON.stringify(said).includes('hash'), JSON.stringify(said)); assert.match(String(said.message), /violates check/); assert.match(String(said.stack), /^\s+at /);
  }
  assert.deepEqual(describe(hash), { error: 'string' }, 'a thrown value is not printed');
});

test('the database connection gets limits, and those already in its address win', () => {
  const url = new URL(withLimits(`postgresql://app:${encodeURIComponent('p@ss')}@db:5432/eventora?connection_limit=3&schema=public&options=-c%20lock_timeout%3D100`));
  assert.equal(url.password, 'p%40ss'); assert.equal(url.searchParams.get('connection_limit'), '3'); assert.equal(url.searchParams.get('schema'), 'public');
  assert.equal(url.searchParams.get('connect_timeout'), '5'); assert.equal(url.searchParams.get('options'), '-c lock_timeout=100 -c statement_timeout=10000 -c idle_in_transaction_session_timeout=15000');
  assert.ok(!url.href.includes('+'));
});
