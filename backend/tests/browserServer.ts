/** Serves the built frontend and the API from one address for the browser tests. Started by scripts/run-db-tests.mjs. */
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createApp } from '../src/app.js';
import { config } from '../src/config/env.js';
import { emailSender } from '../src/email/index.js';
import type { MemorySender } from '../src/email/localSenders.js';
import { hashPassword } from '../src/lib/password.js';
import { prisma } from '../src/lib/prisma.js';
import { verifyDatabase } from './helpers.js';

await verifyDatabase();
await prisma.authThrottle.deleteMany();
const password = `browser ${randomUUID()}`;
const hash = await hashPassword(password);
const app = createApp({ uploadsDir: '/nonexistent', frontendDir: process.env.E2E_FRONTEND_DIR });

/** Two extra addresses that exist only here: one makes an account, the other returns the emails sent to an address. */
const server = createServer((req, res) => {
  const url = new URL(req.url!, 'http://localhost');
  if (!url.pathname.startsWith('/__test/')) return app(req, res);
  const reply = async () => {
    if (url.pathname === '/__test/emails') {
      return (emailSender as MemorySender).sent.filter(m => m.to === url.searchParams.get('to')).map(m => ({ template: m.template, data: m.data }));
    }
    const role = url.searchParams.get('role') ?? 'USER';
    const user = await prisma.user.create({ data: { email: `browser_${randomUUID()}@example.invalid`, name: `Test ${role.toLowerCase()}`, role, password: hash, emailVerifiedAt: new Date() } });
    return { email: user.email, password };
  };
  reply().then(body => res.setHeader('Content-Type', 'application/json').end(JSON.stringify(body)), error => res.writeHead(500).end(String(error)));
});
server.listen(Number(new URL(config.frontendOrigin).port), '127.0.0.1');
