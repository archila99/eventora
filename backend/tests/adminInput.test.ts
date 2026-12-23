import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { seedIdentityProblem, seedTargetProblem } from '../scripts/devSeedGuards.js';
import { createPrompter, OperatorMessage } from '../src/cli/terminalPrompt.js';
import { privilegedPasswordProblem } from '../src/lib/password.js';

const email = 'operator@example.invalid';

test('privileged passwords: length, bcrypt byte limit, variety and predictability', () => {
  const strong = 'Quartz-lemur-42-violin';
  assert.equal(privilegedPasswordProblem(strong, email), null);
  assert.match(privilegedPasswordProblem('Qz7-lemur-vio', email)!, /at least 14/);
  assert.equal(privilegedPasswordProblem('abcdefgh'.repeat(9), email), null, '72 bytes fits');
  assert.match(privilegedPasswordProblem('abcdefgh'.repeat(9) + 'i', email)!, /at most 72 bytes/);
  assert.match(privilegedPasswordProblem('éèêëàâäôöùûü'.repeat(4), email)!, /at most 72 bytes/, 'counts bytes, not characters');
  assert.match(privilegedPasswordProblem('abababababababab', email)!, /different characters/);
  assert.match(privilegedPasswordProblem('Quartz\u0000lemur-42-violin', email)!, /control/);
  for (const weak of ['MyPassWord-is-long-9', 'EVENTORA-launch-day-7', 'the-Operator-was-here-3']) {
    assert.match(privilegedPasswordProblem(weak, email)!, /common words/);
  }
});

function terminal() {
  const input = new PassThrough() as PassThrough & { setRawMode: (raw: boolean) => void };
  const raw: boolean[] = []; let shown = '';
  input.setRawMode = value => { raw.push(value); };
  const output = new PassThrough(); output.on('data', chunk => { shown += chunk; });
  return { input, raw, ask: createPrompter(input, output), shown: () => shown };
}

test('hidden prompts never echo, support editing and pasted multi-line input', async () => {
  const t = terminal();
  t.input.write('a@b.co\rs3cret\u007f\u007fXY\u001b[A\r');
  t.input.write('next\n');
  assert.equal(await t.ask('Email: '), 'a@b.co');
  const hidden = await t.ask('Password: ', { hidden: true });
  assert.ok(hidden.startsWith('s3crXY'));
  assert.ok(t.shown().includes('a@b.co'), 'visible answers are echoed');
  assert.ok(!t.shown().includes('s3c') && !t.shown().includes('X'), 'hidden answers are not');
  assert.deepEqual(t.raw, [true, false, true, false], 'terminal mode is always restored');
});

test('Ctrl-C cancels and restores the terminal', async () => {
  const t = terminal(); t.input.write('partial\u0003');
  await assert.rejects(t.ask('Password: ', { hidden: true }), OperatorMessage);
  assert.deepEqual(t.raw, [true, false]);
  assert.ok(!t.shown().includes('partial'));
});

test('admin CLI refuses arguments and non-interactive input without echoing them', () => {
  const value = randomBytes(12).toString('hex');
  for (const args of [[`--password=${value}`], []]) {
    const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli/createAdmin.ts', ...args], { encoding: 'utf8', input: value, timeout: 15000 });
    assert.equal(r.status, 1);
    assert.match(r.stderr, args.length ? /takes no arguments/ : /interactive terminal/);
    assert.ok(!(r.stdout + r.stderr).includes(value));
  }
});

test('development seed target checks refuse everything but the confirmed local eventora_dev', () => {
  const ok = { NODE_ENV: 'development', DATABASE_URL: 'postgresql://u@localhost:5432/eventora_dev' };
  const confirm = ['--confirm', 'eventora_dev'];
  assert.equal(seedTargetProblem(ok, confirm), null);
  for (const NODE_ENV of [undefined, 'production', 'test']) assert.match(seedTargetProblem({ ...ok, NODE_ENV }, confirm)!, /NODE_ENV/);
  for (const args of [[], ['--confirm'], ['--confirm', 'eventora'], [...confirm, '--force']]) assert.match(seedTargetProblem(ok, args)!, /confirm/);
  for (const db of ['eventora', 'ticket_book', 'eventora_dev_copy', 'eventora_test_x', 'x/eventora_dev']) {
    assert.match(seedTargetProblem({ ...ok, DATABASE_URL: `postgresql://u@localhost/${db}` }, confirm)!, /must name/);
  }
  for (const host of ['db.example.com', '10.0.0.5', 'localhost.example.com']) {
    assert.match(seedTargetProblem({ ...ok, DATABASE_URL: `postgresql://u@${host}/eventora_dev` }, confirm)!, /on this machine/);
  }
  assert.match(seedTargetProblem({ ...ok, DATABASE_URL: undefined }, confirm)!, /missing or invalid/);
});

test('development seed trusts the server-reported identity, not the URL', () => {
  assert.equal(seedIdentityProblem({ name: 'eventora_dev', purpose: 'eventora local development' }), null);
  for (const row of [undefined, { name: 'eventora', purpose: 'eventora local development' }, { name: 'eventora_dev', purpose: null }]) {
    assert.ok(seedIdentityProblem(row));
  }
});

test('the real seed command refuses production before connecting', () => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/seed-dev.ts', '--confirm', 'eventora_dev'], {
    env: { PATH: process.env.PATH, NODE_ENV: 'production', DATABASE_URL: 'postgresql://u@127.0.0.1:1/eventora_dev' }, encoding: 'utf8', timeout: 15000,
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Refusing to seed: NODE_ENV/);
});
