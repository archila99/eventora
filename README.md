# Eventora

Eventora is a full-stack event ticketing application. Artists publish events, attendees reserve and buy tickets, and
administrators manage venues, capacity and refunds.

The main engineering problem is selling a limited number of tickets correctly when many people act at once. The project
focuses on transactional booking, database integrity, secure sign-in and role-based access.

**Status: version 1.0, run as a controlled portfolio demonstration. Registration is closed to the public.**

- Purchases are simulated. No payment is taken.
- Accounts are for people aged 18 or over. The site has [terms of use](frontend/src/pages/Terms.tsx) and a [privacy notice](frontend/src/pages/Privacy.tsx).

**Contents:** [Features](#features) · [Technology](#technology) · [Architecture](#architecture) ·
[Engineering highlights](#engineering-highlights) · [Local setup](#local-setup) · [Configuration](#configuration) ·
[Commands](#commands) · [Testing](#testing) · [Project structure](#project-structure) · [Deployment](#deployment) · [Roadmap](#roadmap)

| Document | Covers |
|---|---|
| [Architecture](docs/ARCHITECTURE.md) | Components, booking protocol, design decisions and known limits |
| [Database](docs/DATABASE.md) | Tables, constraints, migrations, roles and viewing data |
| [Authentication](docs/AUTHENTICATION.md) | Registration, sessions, passwords and administrators |
| [Authorisation](docs/AUTHORIZATION.md) | Permissions, moderation, cancellation, accounts, limits and event times |
| [Frontend](docs/FRONTEND.md) | Structure, design system, accessibility and image sources |
| [API](docs/API.md) | Every endpoint and who can use it |
| [Testing](docs/TESTING.md) | Running the tests and the latest results |
| [Performance](docs/PERFORMANCE.md) | Measurements with much data, before and after paging |
| [Deployment](DEPLOYMENT.md) | Production setup, bot protection, retention, and what the owner has to confirm |
| [Runbook](deploy/RUNBOOK.md) | The exact steps to deploy, update, back up and recover |

## Features

| Who | Can do today |
|---|---|
| Visitors | Search events by title, description, artist, venue and date; see availability, read comments, register |
| Attendees | Reserve one or two tickets per event, held for 10 minutes; confirm a simulated purchase; view reservations, tickets and simulated refunds; comment, reply and withdraw comments |
| Artists | Create events in a form that searches venues and offers free times, published without prior approval, with a photo of their own or a bundled image; edit the text and image; cancel; see ticket totals; comment and reply |
| Administrators | Search accounts, events, reservations and purchases; manage venues and time slots; change capacity; cancel events; hide and restore events and comments; refund tickets; deactivate and reactivate accounts; read the audit log; close or erase an account from the server |

**Not available yet:** ticket prices, real payments or refunds, and moving a published event to another date or venue.

## Technology

Versions are the ones installed from the lockfiles.

| Area | Used |
|---|---|
| Frontend | React 18.3, React Router 7.18, Vite 7.3, TypeScript 5.6, Tailwind CSS 3.4, Radix UI |
| Backend | Express 4.22, TypeScript 5.9, Zod 4.6 |
| Database | PostgreSQL, Prisma 5.22 |
| Authentication and security | Server-side sessions in HttpOnly cookies, scrypt password hashes, [Resend](https://resend.com) for email, Cloudflare Turnstile against robots |
| Testing | Node.js test runner, Playwright, k6 for load testing |
| Deployment | Docker Compose behind Nginx, GitHub Actions for tests |

Tested with Node.js 22.21 and 22.24, and PostgreSQL 14.24 and 16.16. Production uses Node.js 22.24 and PostgreSQL 16.16.
The built site is meant for Chrome and Edge 107, Firefox 104, Safari 16 and later. The automated tests run in Chrome; Firefox and WebKit, the engine of Safari, are an [optional run](docs/TESTING.md#in-a-browser).

## Architecture

```mermaid
flowchart TD
    UI["React frontend"] -->|"JSON over HTTP"| API["Express REST API"]
    API --> MW["Authentication, role checks and validation"]
    MW --> SVC["Services"]
    JOB["Reservation expiry worker"] --> SVC
    SVC --> PRISMA["Prisma ORM"]
    PRISMA --> PG[("PostgreSQL")]
```

The expiry worker is a timer inside the API process. In production the same process also serves the built frontend; see
[Deployment](DEPLOYMENT.md#design).

## Engineering highlights

| What Eventora does | Source |
|---|---|
| Locks the event row before every booking change, then checks capacity again, so competing requests take turns | [`bookingService.ts`](backend/src/services/bookingService.ts) |
| Commits every change together with its audit record, or neither | [`audit.ts`](backend/src/lib/audit.ts) |
| Decides permissions on locked rows, so losing a role or account takes effect at once | [`policy.ts`](backend/src/lib/policy.ts), [`locks.ts`](backend/src/lib/locks.ts) |
| Keeps every sale and comment when an event is cancelled or hidden | [`eventView.ts`](backend/src/services/eventView.ts), [`moderationService.ts`](backend/src/services/moderationService.ts) |
| Limits how long it waits for locks, and retries only deadlocks and serialisation failures | [`bookingTransaction.ts`](backend/src/lib/bookingTransaction.ts) |
| Releases expired reservations in the background and before each new one, exactly once | [`expireReservations.ts`](backend/src/jobs/expireReservations.ts) |
| Backs up application rules with CHECK constraints, and lets PostgreSQL refuse overlapping events | [`booking_integrity`](backend/prisma/migrations/20261115120000_booking_integrity/migration.sql), [`domain_integrity`](backend/prisma/migrations/20261225210000_domain_integrity/migration.sql) |
| Checks the session, role and account status on every protected request, so access ends immediately | [`sessionService.ts`](backend/src/services/sessionService.ts), [`auth.ts`](backend/src/middleware/auth.ts) |
| Sends long lists one page at a time, with the same number of queries whatever the amount of data | [`paging.ts`](backend/src/lib/paging.ts), [`eventView.ts`](backend/src/services/eventView.ts) |
| Returns the same tickets when a purchase is repeated, so a lost reply does no harm | [`bookingService.ts`](backend/src/services/bookingService.ts) |
| Gives up on a slow or lost database in bounded time, and finishes bookings before it stops | [`databaseUrl.ts`](backend/src/lib/databaseUrl.ts), [`shutdown.ts`](backend/src/lib/shutdown.ts) |
| Logs what happened without personal data or secrets | [`log.ts`](backend/src/lib/log.ts), [`requestLog.ts`](backend/src/lib/requestLog.ts) |
| Refuses to start with missing, weak or unsafe settings | [`parseEnv.ts`](backend/src/config/parseEnv.ts) |
| Creates the first administrator only from a terminal, never through the API | [`createAdmin.ts`](backend/src/cli/createAdmin.ts) |
| Needs a solved challenge before it emails anybody, and sends nothing if it can't be checked | [`botCheck.ts`](backend/src/lib/botCheck.ts) |
| Erases a person and keeps the bookings, and repeats erasures after restoring an older backup | [`closureService.ts`](backend/src/services/closureService.ts), [`restore.sh`](deploy/restore.sh) |
| Runs as a database role that cannot change the schema, delete sales or rewrite the audit log | [`runtimeRole.ts`](backend/src/db/runtimeRole.ts) |

PostgreSQL provides the locks, atomic commits and constraint checks, and Prisma provides the transaction API. Eventora's part is
using them consistently in every operation that affects ticket inventory. Tests cover the known races on one database server;
they do not prove that every possible race is excluded. [Architecture](docs/ARCHITECTURE.md#booking-protocol) explains the
reasoning and the limits.

## Local setup

You need Git, Node.js 22.12 or later, npm, and a running PostgreSQL server with its `psql` client.

1. **Get the code and install dependencies**

   ```bash
   git clone https://github.com/archila99/eventora.git
   cd eventora
   npm install
   ```

2. **Create the development database and its roles.** Run this as a PostgreSQL superuser. On Homebrew that is usually your own
   account; otherwise set `PGUSER`, `PGHOST` and `PGPORT` first.

   ```bash
   npm run db:provision:dev
   ```

   This creates `eventora_dev`, and stops with an error if it already exists. If your server requires passwords, set them in
   `psql` with `\password eventora_migrator` and `\password eventora_app`.

3. **Configure the backend**

   ```bash
   cp backend/.env.example backend/.env
   chmod 600 backend/.env
   ```

   In `backend/.env`, set the secret and the database URLs. For a local server without passwords:

   ```
   OTP_HMAC_SECRET=<output of: openssl rand -hex 48>
   DATABASE_URL=postgresql://eventora_app@localhost:5432/eventora_dev
   MIGRATION_DATABASE_URL=postgresql://eventora_migrator@localhost:5432/eventora_dev
   ```

   The frontend needs no configuration for development.

4. **Create the tables**

   ```bash
   npm run db:migrate
   ```

5. **Add demo data** (optional). First set `SEED_DEMO_PASSWORD` in `backend/.env` to a password of 8 to 128 characters, with a number and a special character.

   ```bash
   NODE_ENV=development npm run db:seed -- --confirm eventora_dev
   ```

   This adds fictional venues and events, plus `demo-artist@example.com` and `demo-user@example.com`, which use that password.

6. **Create an administrator** (optional). Without demo data you need one, to add venues and time slots.

   ```bash
   npm run admin:create
   ```

7. **Start the application**

   ```bash
   npm run dev
   ```

   Open <http://localhost:5173>. The API runs at <http://localhost:3001>. Emails, including sign-up codes, are saved in
   `backend/.mail` instead of being sent.

To browse the data safely, set up the [read-only inspection role](docs/DATABASE.md#looking-at-development-data).

## Configuration

Development reads backend settings from `backend/.env`. The production server takes them from the process environment, and the
test runner creates its own. The server stops at startup if a setting it uses is invalid, and never prints the value.

**Backend**

| Variable | Purpose | Required | Default |
|---|---|---|---|
| `NODE_ENV` | `development`, `test` or `production` | Set explicitly in production | `development` |
| `DATABASE_URL` | Application connection, as `eventora_app` | Yes | |
| `FRONTEND_URL` | The one browser origin allowed to call the API | In production, as `https` | `http://localhost:5173` |
| `HOST` | Network address of the API. `127.0.0.1` lets only the same computer connect; a container needs `0.0.0.0` | No | `127.0.0.1` |
| `PORT` | API port | No | `3001` |
| `RESERVATION_EXPIRY_MINUTES` | How long tickets are held, 1 to 1440 | No | `10` |
| `MAX_UPCOMING_EVENTS_PER_ARTIST` | Upcoming events one artist may have | No | `20` |
| `MAX_UPCOMING_EVENTS_PER_VENUE` | The same, at one venue | No | `10` |
| `MAX_NEW_EVENTS_PER_DAY` | Events one artist may post in 24 hours | No | `10` |
| `MAX_DAYS_AHEAD` | How far ahead an event may be | No | `365` |
| `MAX_COMMENTS_PER_10_MINUTES` | Comments and replies per account | No | `10` |
| `OTP_HMAC_SECRET` | Protects stored codes; at least 32 random bytes | Yes | |
| `TRUSTED_PROXIES` | Reverse proxies in front of the server, 0 to 3 | In production, `1` behind Nginx | `0` |
| `EMAIL_PROVIDER` | `resend` sends email; `file` saves it in `backend/.mail` | In production, as `resend` | `file` |
| `EMAIL_FROM` | Sender, such as `Name <address@example.com>` | With `resend` | |
| `RESEND_API_KEY` | Key for [Resend](https://resend.com) | With `resend` | |
| `SIGNUP_EMAILS_PER_DAY` | Daily limit on sign-up emails. Keep it below the provider's quota | No | `70` |
| `RESET_EMAILS_PER_DAY` | The same for password resets | No | `20` |
| `TURNSTILE_SITE_KEY` | Public key of the Turnstile widget. Reaches the page through `/api/config` | In production | No bot check |
| `TURNSTILE_SECRET_KEY` | Its private key | In production | |
| `TURNSTILE_HOSTNAME` | Host name a solved challenge must come from | No | That of `FRONTEND_URL` |
| `PRIVACY_CONTACT_EMAIL` | Address shown in the privacy notice | In production | |

**Commands, frontend and tests**

| Variable | Purpose | Used by |
|---|---|---|
| `MIGRATION_DATABASE_URL` | Schema owner connection, as `eventora_migrator` | `npm run db:migrate`, `account:manage`, `retention:run` |
| `INSPECTION_DATABASE_URL` | Read-only connection, as `eventora_inspector` | `npm run db:studio`, development only |
| `SEED_DEMO_PASSWORD` | Password for the demo accounts | `npm run db:seed`, development only |
| `VITE_API_URL` | API address without `/api`, built into the frontend | Required by `npm run build`; optional in development |
| `TEST_DATABASE_URL` | Disposable test database | `npm run test:integration`, `npm run test:browser` |
| `LOGIN_EMAIL`, `LOGIN_PASSWORD` | Throwaway account | `k6/load.js` |

**Security notes**

- Use different secrets, passwords and API keys in each environment, and never commit an `.env` file.
- Don't give `MIGRATION_DATABASE_URL` to the running application in production.
- Everything in `VITE_API_URL` is visible to users, so never put a secret there.

## Commands

Run these from the repository root.

| Command | Purpose |
|---|---|
| `npm run dev` | Start the backend and frontend |
| `npm run build` | Build both for production. Needs `VITE_API_URL` |
| `npm run typecheck` | Type-check the backend and its tests |
| `npm test` | Tests that need no database |
| `npm run test:integration` | Database tests |
| `npm run test:concurrency` | Only the booking concurrency tests |
| `npm run test:browser` | Browser tests, in the installed Chrome |
| `npm run db:provision:dev` | Create `eventora_dev` and its roles |
| `npm run db:migrate` | Apply migrations and set the application role's access |
| `npm run db:seed -- --confirm eventora_dev` | Add demo data. Needs `NODE_ENV=development` |
| `npm run admin:create` | Create the first administrator |
| `npm --prefix backend run account:manage` | Close, erase, export or correct an account, or remove a text |
| `npm --prefix backend run retention:run` | Apply the retention periods once |
| `deploy/test/acceptance.sh` | Test the production containers. Needs Docker |
| `npm run email:test` | Send one real email through Resend, to check its settings |
| `npm run db:inspect:setup` | Create or refresh the read-only inspection role |
| `npm run db:studio` | Browse `eventora_dev` read-only at <http://localhost:5556> |

Never use `prisma db push`. It skips constraints that protect bookings; see [Database](docs/DATABASE.md#migrations-not-db-push).

## Testing

The repository has 351 automated tests: 74 need no database, 175 run against real PostgreSQL, and 102 run in Chrome. They cover booking races,
rollback, permissions on every endpoint, moderation, cancellation, search, event creation, a lost database, long lists, the Phase 2 upgrade, sign-up, login limits, sessions, password reset, navigation, automatic accessibility checks, administrator creation, constraints and role permissions.
A separate acceptance test runs the production containers, including an encrypted backup and its recovery after an erasure.

[Testing](docs/TESTING.md#latest-full-run) has the latest results. There is no coverage figure yet. See also [Performance](docs/PERFORMANCE.md).

## Project structure

```
backend/
  db/            Role setup and read-only inspection
  prisma/        Schema and migrations
  scripts/       Demo seed and database test runner
  src/
    cli/         Migration, administrator, account and retention commands
    config/      Settings validation
    db/          Application role permissions
    email/       Templates and delivery
    jobs/        Reservation expiry and authentication cleanup
    lib/         Transactions, search, log, passwords, cookies, audit
    middleware/  Authentication and role checks
    routes/      HTTP endpoints
    services/    Business rules
  tests/         Automated tests
deploy/          Production settings, Nginx, backup and recovery, acceptance test
docs/            Detailed documentation
e2e/             Browser tests
frontend/
  artwork/       Vector sources of the event images
  public/        Event images and icons
  src/           React application
k6/              Load test scripts
scripts/         Copies the shared image list into both applications
shared/          Image list used by both applications
```

## Deployment

Eventora runs at `https://eventora.alibekkerimov.dev` as a demonstration with closed registration. [Some points](DEPLOYMENT.md#required-before-registration-opens-to-the-public) have to be verified before that can change. It uses Docker Compose with PostgreSQL 16 on a private network, behind Nginx with HTTPS, on an
OVHcloud server running Ubuntu 24.04 LTS. See [Deployment](DEPLOYMENT.md) and the
[runbook](deploy/RUNBOOK.md).

## Roadmap

| Phase | Work | Status |
|---|---|---|
| 1 | Security foundations and verification | Completed locally; external security closure pending |
| 2 | Genuine email verification and authentication security | Completed |
| 3 | Authorisation and content moderation | Completed locally |
| 4 | Booking and backend reliability, search, event form | Completed locally |
| 5 | Frontend architecture and usability | Completed locally |
| 6 | Responsive desktop and mobile redesign | Completed locally |
| 7 | Production Docker configuration | Completed locally |
| 8 | Bot protection, retention, erasure and privacy notice | Completed locally |
| 9 | VPS deployment | Deployed by the owner; registration closed |
| 10 | CI/CD, monitoring and maintenance | Tests run on GitHub; backups and health check run on the server |

## Author

Alibek Kerimov · [github.com/archila99](https://github.com/archila99)
