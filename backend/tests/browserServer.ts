/** Serves the built frontend and the API from one address for the browser tests. Started by scripts/run-db-tests.mjs. */
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createApp } from '../src/app.js';
import { config } from '../src/config/env.js';
import { emailSender } from '../src/email/index.js';
import type { MemorySender } from '../src/email/localSenders.js';
import { botCheck } from '../src/lib/botCheck.js';
import { hashPassword } from '../src/lib/password.js';
import { prisma } from '../src/lib/prisma.js';
import { LIMITS } from '../src/services/throttleService.js';
import { fixture, verifyDatabase } from './helpers.js';

await verifyDatabase();
await prisma.authThrottle.deleteMany();
// Every test comes from this one computer. The real limits are tested in signup.test.ts and passwordReset.test.ts.
for (const limit of [LIMITS.signupPerAddressHour, LIMITS.resetPerAddress] as Array<{ max: number }>) limit.max = 1000;
const password = `browser-1-${randomUUID()}`;
const hash = await hashPassword(password);
/** Each event starts a minute before the previous one, so that the newest is always the first on the home page. */
let made = 0; let days = 0;
async function newEvent(name: string, startsAt?: Date) {
  const f = await fixture(5, 0); const title = `${name} ${f.prefix.slice(5, 13)}`;
  const start = startsAt ?? new Date(f.event.startsAt.getTime() - ++made * 60_000);
  await prisma.event.update({ where: { id: f.event.id }, data: { title, startsAt: start, endsAt: new Date(start.getTime() + 3_600_000), date: start.toISOString().slice(0, 10) } });
  return { ...f, title };
}
const app = createApp({ uploadsDir: '/nonexistent', frontendDir: process.env.E2E_FRONTEND_DIR });

// Answers like Cloudflare for the tokens of e2e/bot-check.ts, which say what they were made for. Each works once.
const used = new Set<string>();
const cloudflare = createServer(async (req, res) => {
  let body = ''; for await (const chunk of req) body += chunk;
  const { response } = JSON.parse(body); const [state, action, hostname] = response.split('|');
  const success = state === 'ok' && !used.has(response); used.add(response);
  res.setHeader('Content-Type', 'application/json').end(JSON.stringify(success ? { success, action, hostname } : { success, 'error-codes': ['invalid-input-response'] }));
}).listen(0, '127.0.0.1', () => { const address = cloudflare.address(); if (address && typeof address !== 'string') botCheck.url = `http://127.0.0.1:${address.port}/`; });

/** Extra addresses that exist only here: they make an account or an event, and return the emails sent to an address. */
const server = createServer((req, res) => {
  const url = new URL(req.url!, 'http://localhost');
  if (!url.pathname.startsWith('/__test/')) return app(req, res);
  const reply = async () => {
    if (url.pathname === '/__test/emails') {
      return (emailSender as MemorySender).sent.filter(m => m.to === url.searchParams.get('to')).map(m => ({ template: m.template, data: m.data }));
    }
    if (url.pathname === '/__test/event') {
      const f = await newEvent('Concert');
      await prisma.user.update({ where: { id: f.artist.id }, data: { password: hash, name: 'Test artist' } });
      return { id: f.event.id, title: f.title, artist: { email: f.artist.email, password } };
    }
    if (url.pathname === '/__test/events') {
      // Many events on a day of their own, long after those of all other tests.
      const day = new Date(Date.UTC(2090, 0, ++days)); const titles: string[] = [];
      for (let i = 0; i < Number(url.searchParams.get('count')); i++) titles.push((await newEvent(`Show ${i + 1}:`, new Date(day.getTime() + i * 60_000))).title);
      return { day: day.toISOString().slice(0, 10), titles };
    }
    if (url.pathname === '/__test/comments') {
      // 201 comments, one more than a page. The latest is a reply to the oldest. With `moderated`, the oldest is withdrawn, so its
      // reply comes a page earlier, and the second one is hidden and has a conversation below it.
      const moderated = url.searchParams.has('moderated'); const parents: Record<number, number> = moderated ? { 200: 0, 199: 198, 198: 1 } : { 200: 0 };
      const eventId = url.searchParams.get('event')!; const { artistId } = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
      await prisma.eventComment.createMany({ data: Array.from({ length: 201 }, (_, i) => ({ id: `${eventId}-${i}`, eventId, userId: artistId, content: `Remark ${i}.`, createdAt: new Date(Date.now() - (300 - i) * 1000), parentId: i in parents ? `${eventId}-${parents[i]}` : null })) });
      if (moderated) {
        await prisma.eventComment.update({ where: { id: `${eventId}-0` }, data: { withdrawnAt: new Date() } });
        const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } }); await prisma.eventComment.update({ where: { id: `${eventId}-1` }, data: { hiddenAt: new Date(), hiddenById: admin.id, hiddenReason: 'Browser test' } });
      }
      return {};
    }
    const role = url.searchParams.get('role') ?? 'USER';
    const user = await prisma.user.create({ data: { email: `browser_${randomUUID()}@example.invalid`, name: `Test ${role.toLowerCase()}`, role, password: hash, emailVerifiedAt: new Date() } });
    return { email: user.email, password };
  };
  reply().then(body => res.setHeader('Content-Type', 'application/json').end(JSON.stringify(body)), error => res.writeHead(500).end(String(error)));
});
server.listen(Number(new URL(config.frontendOrigin).port), '127.0.0.1');
