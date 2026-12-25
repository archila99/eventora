import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { hashPassword, needsRehash, passwordProblem, verifyPassword } from '../src/lib/password.js';

const email = 'operator@example.invalid';

test('new passwords need eight characters, a number and a special character', () => {
  assert.match(passwordProblem('kettle7', email)!, /at least 8/); assert.match(passwordProblem('ketl#7m', email)!, /at least 8/); assert.equal(passwordProblem('ketle#7m', email), null);
  assert.match(passwordProblem('mauve-lantern', email)!, /a number/); assert.match(passwordProblem('mauve lantern 42', email)!, /special character/, 'a space is not one');
  for (const fine of ['ab12!@#$', 'ветер#42', 'été2026?', 'mauve_lantern_7', '🎻violin42']) assert.equal(passwordProblem(fine, email), null, fine);
  const long = 'Quartz-lemur-42-'.repeat(8); assert.equal(long.length, 128); assert.equal(passwordProblem(long, email), null); assert.match(passwordProblem(long + 'x', email)!, /at most 128/);
  assert.match(passwordProblem('Quartz\u0000lemur-42', email)!, /control/);
});

test('new passwords: predictable ones are refused even if they have every kind of character', () => {
  for (const weak of ['Password1!', 'Qwerty1!', '12345678!', 'aaaaaaa1!', 'Welcome#1', 'eventora1!', 'operator1!', `${email}1`]) assert.match(passwordProblem(weak, email)!, /too easy to guess/, weak);
});

test('hashes are salted, verify correctly and tell long passwords apart', async () => {
  const long = 'x'.repeat(100); const [a, b] = await Promise.all([hashPassword(long), hashPassword(long)]);
  assert.notEqual(a, b); assert.match(a, /^\$scrypt\$ln=15,r=8,p=3\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/); assert.equal(needsRehash(a), false);
  assert.equal(await verifyPassword(long, a), true); assert.equal(await verifyPassword(long + 'y', a), false); assert.equal(await verifyPassword('', a), false);
  const accented = await hashPassword('café'.normalize('NFC')); assert.equal(await verifyPassword('café'.normalize('NFD'), accented), true);
});

test('older bcrypt hashes still verify and are marked for replacement', async () => {
  const old = await bcrypt.hash('older password', 4);
  assert.equal(needsRehash(old), true); assert.equal(await verifyPassword('older password', old), true); assert.equal(await verifyPassword('wrong', old), false);
  assert.equal(await verifyPassword('anything', 'unused'), false, 'an unusable hash matches nothing');
});

test('a burst of hashes leaves the server responsive, and an endless queue is refused', async () => {
  let worst = 0; let last = performance.now();
  const timer = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; }, 5);
  const results = await Promise.allSettled(Array.from({ length: 70 }, () => hashPassword('a busy moment at the door'))); clearInterval(timer);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 63, 'three running and sixty waiting');
  for (const r of results) if (r.status === 'rejected') assert.equal(r.reason.status, 503);
  // One bcryptjs hash blocked everything for about 50 ms, and a burst of them for seconds.
  assert.ok(worst < 250, `blocked for ${Math.round(worst)} ms`);
  assert.ok(await hashPassword('and it recovers afterwards'));
});
