import { test, after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileSender, MemorySender } from '../src/email/localSenders.js';
import { ResendSender } from '../src/email/resendSender.js';
import { render, type Template, type TemplateData } from '../src/email/templates.js';

// A local stand-in for Resend. These tests never contact the real service.
type Reply = { status: number; body?: unknown } | 'hang' | 'drop';
let replies: Reply[] = [];
let received: Array<{ headers: IncomingMessage['headers']; body: string }> = [];
const logged: string[] = [];
const original = { log: console.log, error: console.error };
let server: Server; let endpoint: string;
const apiKey = 're_' + 'k'.repeat(24);
const message = { to: 'someone@example.invalid', template: 'verificationCode', data: { code: '482915', minutes: 10 }, idempotencyKey: 'signup/abc/1' } as const;
const send = (options = {}) => new ResendSender({ apiKey, from: 'Eventora <noreply@example.invalid>', endpoint, timeoutMs: 150, retryDelayMs: 1, ...options }).send(message);

before(async () => {
  server = createServer((req, res) => {
    let body = ''; req.on('data', c => { body += c; }).on('end', () => {
      received.push({ headers: req.headers, body });
      const reply = replies.shift(); assert.ok(reply, 'unexpected request');
      if (reply === 'hang') return; if (reply === 'drop') return void req.socket.destroy();
      res.writeHead(reply.status, { 'Content-Type': 'application/json', Location: '/elsewhere' }).end(JSON.stringify(reply.body ?? {}));
    });
  }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string'); endpoint = `http://127.0.0.1:${address.port}/emails`;
  for (const name of ['log', 'error'] as const) console[name] = (...args: unknown[]) => { logged.push(args.join(' ')); };
});
beforeEach(() => { replies = []; received = []; });
after(() => { Object.assign(console, original); server.closeAllConnections(); server.close(); });

const sent = { status: 200, body: { id: 'mail-1' } };
const error = (status: number, name: string) => ({ status, body: { name, message: `about ${message.to}` } });

test('a delivered email carries the key, sender, both formats and the idempotency key', async () => {
  replies = [sent]; assert.deepEqual(await send(), { ok: true, id: 'mail-1' });
  const [{ headers, body }] = received; const mail = JSON.parse(body);
  assert.equal(headers.authorization, `Bearer ${apiKey}`); assert.equal(headers['idempotency-key'], message.idempotencyKey);
  assert.deepEqual(mail.to, [message.to]); assert.equal(mail.from, 'Eventora <noreply@example.invalid>');
  assert.ok(mail.text.includes('482915') && mail.html.includes('482915') && !mail.subject.includes('482915'));
});

test('temporary failures are retried once with an identical request', async () => {
  for (const first of ['hang', 'drop', error(500, 'application_error'), error(503, 'service_unavailable'), error(429, 'rate_limit_exceeded'),
    error(409, 'concurrent_idempotent_requests')] as Reply[]) {
    received = []; replies = [first, sent]; assert.equal((await send()).ok, true, JSON.stringify(first));
    assert.equal(received.length, 2); assert.equal(received[0].body, received[1].body);
    assert.equal(received[0].headers['idempotency-key'], received[1].headers['idempotency-key']);
    received = []; replies = [first, first]; assert.deepEqual(await send(), { ok: false, reason: 'unavailable' }); assert.equal(received.length, 2);
  }
});

test('permanent failures and exhausted quotas are not retried', async () => {
  for (const [reply, reason] of [[error(400, 'validation_error'), 'rejected'], [error(401, 'missing_api_key'), 'rejected'], [error(403, 'suspended_api_key'), 'rejected'],
    [error(409, 'invalid_idempotent_request'), 'rejected'], [error(422, 'missing_required_field'), 'rejected'],
    [error(429, 'daily_quota_exceeded'), 'quota'], [error(429, 'monthly_quota_exceeded'), 'quota']] as const) {
    received = []; replies = [reply]; assert.deepEqual(await send(), { ok: false, reason }); assert.equal(received.length, 1);
  }
});

test('redirects are not followed, so the key cannot reach another server', async () => {
  replies = [{ status: 302 }, { status: 302 }]; assert.equal((await send()).ok, false);
  assert.equal(received.length, 2);
});

test('logs contain no address, code, key or provider text', async () => {
  replies = [{ status: 200, body: { id: `${message.to}\nforged line` } }]; assert.equal((await send()).ok, true);
  assert.ok(logged.length > 10);
  for (const line of logged) assert.ok(![message.to, '482915', apiKey, 'forged', 'about', '\n'].some(value => line.includes(value)), line);
  assert.ok(logged.some(line => /^\[email_failed\] template=verificationCode reason=quota detail=429 daily_quota_exceeded ms=\d+$/.test(line)));
});

test('every template renders its values in both formats and escapes them', () => {
  const samples: TemplateData = {
    verificationCode: { code: '<b>&"1', minutes: 10 }, existingAccount: { loginUrl: 'https://e.test/login?a=1&b="2"', resetUrl: 'https://e.test/forgot' },
    passwordReset: { url: 'https://e.test/reset#token=<script>', minutes: 30 }, passwordChanged: { resetUrl: 'https://e.test/forgot' },
  };
  for (const [template, data] of Object.entries(samples)) {
    const mail = render(template as Template, data as never);
    assert.ok(mail.subject.startsWith('Your Eventora') || mail.subject.includes('Eventora'), template);
    for (const value of Object.values(data).map(String)) assert.ok(mail.text.includes(value), `${template} text has ${value}`);
    assert.ok(!/<script>|<b>|"2"/.test(mail.html), template); assert.ok(!/undefined|\[object/.test(mail.text + mail.html), template);
  }
});

test('the development sender saves a private file, and both local senders report failure', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'eventora-mail-'));
  try {
    assert.equal((await new FileSender(path.join(dir, 'mail')).send(message)).ok, true);
    const [name] = readdirSync(path.join(dir, 'mail')); const file = path.join(dir, 'mail', name);
    assert.match(readFileSync(file, 'utf8'), /482915/); assert.equal(statSync(file).mode & 0o777, 0o600);
    writeFileSync(path.join(dir, 'blocked'), ''); assert.deepEqual(await new FileSender(path.join(dir, 'blocked')).send(message), { ok: false, reason: 'unavailable' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const memory = new MemorySender(); assert.equal((await memory.send(message)).ok, true); assert.equal(memory.sent[0].to, message.to);
  memory.failWith = 'quota'; assert.deepEqual(await memory.send(message), { ok: false, reason: 'quota' }); assert.equal(memory.sent.length, 1);
});
