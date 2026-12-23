# Eventora

A full-stack event ticketing application with administrators, artists and attendees, venues, time slots, and
reservations that stay correct under concurrent demand. Ticket purchases are simulated: no payment is taken.

**Status:** in development and not publicly deployed. Sign-up codes are currently shown in the browser
instead of being emailed, so the app must not be exposed to the public yet. See [DEPLOYMENT.md](DEPLOYMENT.md).

## Features

- **Administrators** manage venues and time slots, change event capacity, cancel events, refund tickets, deactivate users, and read the audit log.
- **Artists** publish events into free venue slots without prior approval.
- **Attendees** reserve one or two tickets per event, held for 10 minutes, then confirm the simulated purchase. They can also comment on events.

## Tech stack

- **Backend:** Node.js, Express, TypeScript, Prisma, PostgreSQL
- **Frontend:** React, Vite, TypeScript, React Router, Tailwind CSS
- **Authentication:** 15-minute JWT access tokens, plus rotating single-use refresh tokens in an HttpOnly cookie

## Local setup

You need Node.js 20 or later, npm, and a PostgreSQL server with its `psql` client. PostgreSQL 16 is the target
version; the test suite has so far been run on PostgreSQL 14.

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Create the development database and its roles.** Run this as a PostgreSQL administrator. On Homebrew that is
   usually your own account; otherwise set `PGUSER`, `PGHOST` and `PGPORT` first.

   ```bash
   npm run db:provision:dev
   ```

   This creates `eventora_dev` and two roles. It stops with an error if the database already exists and never alters one.
   If your server requires passwords, set them with `\password eventora_migrator` and `\password eventora_app` in `psql`.

3. **Configure the backend**

   ```bash
   cp backend/.env.example backend/.env
   chmod 600 backend/.env
   ```

   Fill in the empty values in `backend/.env`. For a local server without passwords, the two URLs are:

   ```
   DATABASE_URL=postgresql://eventora_app@localhost:5432/eventora_dev
   MIGRATION_DATABASE_URL=postgresql://eventora_migrator@localhost:5432/eventora_dev
   ```

   Run `openssl rand -hex 48` twice, once for each JWT secret.

4. **Create the tables, then optionally add demo data**

   ```bash
   npm run db:migrate
   NODE_ENV=development npm run db:seed -- --confirm eventora_dev
   ```

   The seed adds fictional venues, slots, events, one artist and one attendee. Their password is your own `SEED_DEMO_PASSWORD`.

5. **Create an administrator** (optional). The password is typed at a hidden prompt.

   ```bash
   npm run admin:create
   ```

6. **Run the app**

   ```bash
   npm run dev
   ```

   Open <http://localhost:5173>. The API listens on <http://localhost:3001>.

## Accounts

No account or password is built into this repository.

- **Artists and attendees** register in the app. Registration never accepts the administrator role.
- **The first administrator** is created only by `admin:create`, run by someone with shell access. It refuses to run
  if any administrator already exists, and there is no override. See [administrator recovery](DEPLOYMENT.md#administrator-recovery).
- **Demo accounts** exist only in `eventora_dev`, if you run the seed.

## Commands

Run these from the repository root.

| Command | Purpose |
|---|---|
| `npm run dev` | Start the backend and frontend |
| `npm run build` | Build both for production |
| `npm run typecheck` | Type-check the backend and its tests |
| `npm test` | Unit tests; no database needed |
| `npm run test:integration` | All database tests; needs an isolated test database |
| `npm run test:concurrency` | Only the booking concurrency tests |
| `npm run db:provision:dev` | Create `eventora_dev` and the database roles |
| `npm run db:migrate` | Apply migrations and set the application role's access |
| `npm run db:seed -- --confirm eventora_dev` | Add demo data; needs `NODE_ENV=development` set |
| `npm run admin:create` | Create the first administrator |
| `npm run db:inspect:setup` | Create or refresh the read-only inspection role in `eventora_dev` |
| `npm run db:studio` | Browse `eventora_dev` read-only at <http://localhost:5556> |

The frontend build needs `VITE_API_URL`; see `frontend/.env.example`.

## Configuration

All backend settings are validated at startup by `backend/src/config`. Invalid settings stop the process with a message
that names each variable but never shows its value.

| Variable | Required | Default |
|---|---|---|
| `NODE_ENV` | no: `development`, `test` or `production` | `development` |
| `DATABASE_URL` | yes, using `eventora_app` | |
| `MIGRATION_DATABASE_URL` | for `db:migrate` only, using `eventora_migrator` | |
| `INSPECTION_DATABASE_URL` | for `db:studio` only, using `eventora_inspector` | |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | yes: different, random, at least 32 bytes | |
| `FRONTEND_URL` | in production: exact `https` origin | `http://localhost:5173` |
| `PORT` | no | `3001` |
| `ACCESS_TOKEN_EXPIRES_IN` | no: `1m` to `24h` | `15m` |
| `REFRESH_TOKEN_EXPIRES_IN` | no: `1h` to `90d`, longer than the access token | `7d` |
| `RESERVATION_EXPIRY_MINUTES` | no: `1` to `1440` | `10` |
| `SEED_DEMO_PASSWORD` | for `db:seed` only | |

Only development reads `backend/.env`. Production takes its settings from the process environment, and tests generate
their own secrets. The older names `JWT_SECRET`, `ACCESS_TOKEN_SECRET` and `REFRESH_TOKEN_SECRET` no longer work.
Startup can reject short or placeholder secrets, but length does not prove randomness, so always generate them.

## Database

The schema changes only through the migrations in `backend/prisma/migrations`. Do not use `prisma db push`: it skips the
CHECK constraints and the partial unique index that protect bookings, because Prisma's schema language cannot express them.

- `eventora_migrator` owns the schema and is used only by `db:migrate`.
- `eventora_app` runs the application. It can read and write data but cannot change the schema, and the audit log is append-only for it.

### Looking at the data

Browse the development database with a third role, `eventora_inspector`, which can only read. Set it up once, after migrating:

```bash
npm run db:inspect:setup
```

Add this line to `backend/.env` (include a password if your server requires one), then run `npm run db:studio`:

```
INSPECTION_DATABASE_URL=postgresql://eventora_inspector@localhost:5432/eventora_dev
```

Password hashes, tokens and verification codes are not visible, and any edit made in Studio is refused by PostgreSQL.
For SQL, use `psql -d eventora_dev -U eventora_inspector`; on `"User"`, name the columns you want, because `SELECT *` includes the hidden password.

Do not run `prisma studio` directly. It uses the application role, so it shows password and token hashes, can edit data, accepts
connections from your network, and fails on `User` because the application has no access to the unused `OtpCode` table.

To make a new column or table visible, add it to both `backend/db/inspection.sql` and `backend/db/inspection.prisma`, then run the setup again.
A test keeps the two files in step.

### Changing the schema

To change the schema, edit `schema.prisma` and generate SQL with `npx prisma migrate diff`, or write it by hand. Review it,
save it in a new migration folder, and list any new table in `backend/src/db/runtimeRole.ts`. Never edit an applied migration.
Generated SQL currently also proposes dropping three unused legacy tables and the old `VerificationCode.code` column.
Leave that out: their removal is planned with the email verification work.

## Tests

Integration tests run only against a database that is named `eventora_test_*` and carries a specific comment. The runner
refuses anything else before connecting. Create one as a PostgreSQL superuser; the tests create a temporary role to check permissions.

```bash
createdb eventora_test_local
psql -d postgres -c "COMMENT ON DATABASE eventora_test_local IS 'eventora isolated integration tests'"
TEST_DATABASE_URL=postgresql://YOUR_SUPERUSER@localhost:5432/eventora_test_local npm run test:integration
```

Use a fresh database if a run is interrupted. Load tests are described in [k6/README.md](k6/README.md).

## API overview

All paths start with `/api`.

- **Auth:** `POST /auth/register`, `/auth/verify-otp`, `/auth/login`, `/auth/refresh`, `/auth/logout`; `GET /auth/me`
- **Public:** `GET /locations`, `/time-slots`, `/events`, `/events/:id`, `/events/:id/comments`, `/health`
- **Artist:** `POST /events`, `GET /events/my/requests`
- **Verified users:** `POST /reservations`, `GET /reservations/my`, `/reservations/:id`; `POST /tickets/purchase/:reservationId`, `GET /tickets/my`
- **Signed-in users:** `POST /events/:id/comments`, `DELETE /events/:id/comments/:commentId`
- **Administrator:** create, update and deactivate `/locations` and `/time-slots`; `GET /admin/events`, `/admin/reservations`, `/admin/purchases`, `/admin/audit`, `/users`; `POST /admin/events/:id/cancel`, `/admin/tickets/:id/refund`; `PATCH /admin/events/:id/capacity`, `/admin/users/:id/deactivate`

## Business rules

- Each attendee can hold at most two tickets per event and one active reservation per event.
- Unpaid reservations expire after 10 minutes and release their tickets.
- An event's capacity cannot exceed its venue's when created; an administrator can change it later.
- A venue can host one event per date and time slot.
- Cancelling an event deletes it with its reservations and tickets, which frees the slot.
- People can reply to other people's comments, but not to their own.

There is no password reset yet.
