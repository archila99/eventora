/** Runs the real API for one database suite, with ways to make requests overlap or fail at a chosen moment. */
import assert from 'node:assert/strict';
import { after, afterEach, before } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Prisma } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { cleanup, deferred, fixture, ORIGIN, sessionCookie, verifyDatabase } from './helpers.js';

type Fixture = Awaited<ReturnType<typeof fixture>>;
export type Reply = { status: number; body: any };
let server: Server; let base = ''; let uploadsDir = '';
/** The folder of uploaded event images, new for each suite. */
export const uploads = () => uploadsDir;
let intercept: ((p: Prisma.MiddlewareParams) => Promise<void> | void) | undefined;
let clock: Date | undefined;
const owned: Fixture[] = [];
const cookies = new Map<string, string>();

prisma.$use(async (p, next) => {
  // Every deadline is compared with the database clock, which is read by exactly one query.
  if (clock && p.action === 'queryRaw' && JSON.stringify(p.args).includes('clock_timestamp() AS now')) return [{ now: clock }];
  await intercept?.(p);
  return next(p);
});

/** Call once per suite. Everything made with `make` is checked for deletion afterwards. */
export function useApi() {
  before(async () => {
    await verifyDatabase();
    uploadsDir = mkdtempSync(path.join(tmpdir(), 'eventora-test-uploads-'));
    server = createApp({ uploadsDir }).listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    base = `http://127.0.0.1:${address.port}/api`;
  });
  afterEach(async () => {
    intercept = undefined; clock = undefined; cookies.clear();
    await prisma.authThrottle.deleteMany();
    await cleanup(...owned.splice(0));
  });
  after(async () => { server?.close(); rmSync(uploadsDir, { recursive: true, force: true }); await prisma.$disconnect(); });
}

export async function make(capacity = 10, users = 2) {
  const f = await fixture(capacity, users); owned.push(f);
  for (const user of [f.artist, f.admin, ...f.attendees]) await signIn(user);
  return f;
}

/** Gives the user a new session, as a login does. */
export const signIn = async (user: { id: string }) => { cookies.set(user.id, await sessionCookie(user.id)); };

/** Sends a request as a user, or as a visitor when `user` is null. */
export async function send(user: { id: string } | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  const response = await fetch(base + path, {
    method, headers: { origin: ORIGIN, cookie: (user && cookies.get(user.id)) ?? '', 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  try { return { status: response.status, body: JSON.parse(text) }; } catch { return { status: response.status, body: text }; }
}

/** Sends a file as it is, or gets one. */
export const sendFile = async (user: { id: string } | null, path: string, file?: Buffer, type = '', headers: Record<string, string> = {}) => fetch(base + path, {
  method: file ? 'POST' : 'GET', headers: { origin: ORIGIN, cookie: (user && cookies.get(user.id)) ?? '', ...(file && { 'Content-Type': type }), ...headers },
  body: file && new Uint8Array(file), signal: AbortSignal.timeout(15000),
});

/** The header with which administrators search, so that the text stays out of the address. */
export const searching = (text: string) => ({ 'X-Search': encodeURIComponent(text) });

/** Every record of a paged list, collected page by page as a client does it. */
export async function everyPage(user: { id: string } | null, path: string, headers?: Record<string, string>): Promise<any[]> {
  const items: any[] = []; let cursor: string | null = null;
  do {
    const reply = await send(user, 'GET', path + (cursor ? `${path.includes('?') ? '&' : '?'}cursor=${cursor}` : ''), undefined, headers);
    assert.equal(reply.status, 200, JSON.stringify(reply.body)); items.push(...reply.body.items); cursor = reply.body.nextCursor;
  } while (cursor);
  assert.equal(new Set(items.map(item => item.id)).size, items.length, 'no record comes twice');
  return items;
}

/** Makes the database clock read this time in every deadline check. */
export const setClock = (now: Date | undefined) => { clock = now; };

/** The Prisma calls that `work` makes. */
export async function queriesDuring(work: () => Promise<void>): Promise<Prisma.MiddlewareParams[]> {
  const seen: Prisma.MiddlewareParams[] = []; intercept = p => { seen.push(p); };
  try { await work(); } finally { intercept = undefined; }
  return seen;
}

/** While `work` runs, saving this audit record (or any) fails. */
export async function withFailingAudit<T>(work: () => Promise<T>, action?: string): Promise<T> {
  intercept = p => { if (p.model === 'AuditLog' && (!action || p.args.data.action === action)) throw new Error('CONTROLLED_TEST_FAILURE'); };
  try { return await work(); } finally { intercept = undefined; }
}

/**
 * Overlaps two changes in a known order without guessing with delays. `first` does all its work and
 * holds its locks, just short of its audit record. `second` then starts, and only once PostgreSQL
 * reports it as blocked (or it has finished on its own) may `first` commit. `waiting` receives the
 * statement that `second` is stuck in.
 */
export async function overlap<A, B>(first: () => Promise<A>, second: () => Promise<B>, waiting?: (statement: string) => void): Promise<[A, B]> {
  const entered = deferred(); const release = deferred(); let used = false;
  intercept = async p => { if (!used && p.model === 'AuditLog' && p.action === 'create') { used = true; entered.resolve(); await release.promise; } };
  try {
    const a = first(); await Promise.race([entered.promise, a.catch(() => undefined)]);
    assert.ok(used, 'the first change reached its audit record');
    const b = second(); let settled = false; const done = () => { settled = true; }; b.then(done, done);
    while (!settled) {
      const [blocked] = await prisma.$queryRaw<Array<{ query: string }>>`
        SELECT query FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
      if (blocked) { waiting?.(blocked.query); break; }
    }
    release.resolve();
    return [await a, await b];
  } finally { release.resolve(); intercept = undefined; }
}

export const auditCount = (action: string, entityId: string) => prisma.auditLog.count({ where: { action, entityId } });
