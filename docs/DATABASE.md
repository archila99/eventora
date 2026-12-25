# Database

Eventora uses PostgreSQL through Prisma. The schema is in [`schema.prisma`](../backend/prisma/schema.prisma), and the
[migrations](../backend/prisma/migrations) are the only supported way to create or change it.

## Main tables

```mermaid
erDiagram
    User ||--o{ Event : "creates as artist"
    User ||--o{ Reservation : makes
    User |o--o{ Ticket : owns
    User ||--o{ EventComment : writes
    User ||--o{ Session : "signed in by"
    User |o--o{ AuditLog : causes
    Location ||--o{ Event : hosts
    TimeSlot ||--o{ Event : schedules
    Event ||--o{ Reservation : has
    Event ||--o{ Ticket : has
    Event ||--o{ EventComment : has
    Reservation |o--o{ Ticket : holds
```

`SignupChallenge` holds sign-ups that are not verified yet, for at most an hour. `PasswordResetToken` holds reset links, and
`AuthThrottle` counts attempts. `VerificationCode` belongs to an earlier purchase confirmation step that was removed. The booking code
still clears it, so it stays until that code is next changed.

## Constraints and indexes

| Rule | Enforced by |
|---|---|
| Event capacity is above zero | CHECK `Event_capacity_positive` |
| A reservation is for one or two tickets | CHECK `Reservation_quantity_range` |
| Reservation and ticket statuses are known values | CHECK `Reservation_status_valid`, `Ticket_status_valid` |
| A sold ticket has an owner and a purchase time | CHECK `Ticket_sold_owner` |
| One active reservation per attendee and event | Partial unique index `Reservation_one_active_user_event` |
| One event per venue, date and time slot | Unique index on `Event` |
| One account per email address | Unique index on `User` |
| Roles are known values | CHECK `User_role_valid` |
| Email addresses are stored in lowercase | CHECK `User_email_normalised` |

Five more indexes support the booking and expiry queries. All of these rules are checked against a real database by
[`database.test.ts`](../backend/tests/database.test.ts).

## Migrations, not `db push`

`prisma db push` copies `schema.prisma` to the database without recording a migration. Prisma's schema language can't express
the CHECK constraints or the partial index above, so a database made that way silently lacks them. Use:

```bash
npm run db:migrate
```

This applies pending migrations as the schema owner, then gives the application role exactly the access listed in
[`runtimeRole.ts`](../backend/src/db/runtimeRole.ts). It fails if a new table isn't listed there.

The migration `20261224160000_drop_unused_auth_tables` permanently deletes six old authentication tables. They hold only old login
tokens, expired codes and unfinished sign-ups. To keep a copy, run `pg_dump` before migrating a database that was used before Phase 2.

To change the schema:

1. Edit `schema.prisma`, then write the SQL by hand or draft it with `npx prisma migrate diff`.
2. Review it and save it in a new migration folder. Never edit an applied migration.
3. List any new table in `runtimeRole.ts`.

`migrate diff` currently also proposes dropping the old `VerificationCode.code` column. Leave that out.

## Backup and recovery

Back up `eventora_dev` before migrating it. The file contains password hashes, so keep it private and outside the repository:

```bash
umask 077 && mkdir -p ~/eventora-backups
pg_dump -h localhost -Fc -d eventora_dev -f ~/eventora-backups/eventora_dev.dump
```

To check a backup, restore it into a new database and compare the two. To recover, stop the application and run:

```bash
psql -X -h localhost -d postgres -c 'ALTER DATABASE eventora_dev RENAME TO eventora_dev_failed'
pg_restore -h localhost --exit-on-error --create -d postgres ~/eventora-backups/eventora_dev.dump
psql -X -h localhost -d eventora_dev -c 'ALTER SCHEMA public OWNER TO eventora_migrator'
npm run db:migrate
```

This keeps the failed database under another name. The third command is needed because PostgreSQL 14 backups don't record who owns the
`public` schema.

## Roles

| Role | Used by | Can do |
|---|---|---|
| `eventora_migrator` | `npm run db:migrate` only | Owns the database and its schema |
| `eventora_app` | The running application | Read and write the data each table needs. Cannot change the schema, and can only read and add to the audit log |
| `eventora_inspector` | A developer, in `eventora_dev` only | Read eight tables, without password hashes, tokens or codes |

None of them is a superuser. In production, the application refuses to start if its role could change the schema.

## Separate databases

| Purpose | Name | Protection |
|---|---|---|
| Development | `eventora_dev` | The only database the demo seed and inspection setup accept |
| Automated tests | `eventora_test_*` | The test runner also requires a specific database comment, and refuses the configured development database |
| Production | Planned: `eventora` | The seed refuses to run; development and test names are rejected at startup |

[`provision.sql`](../backend/db/provision.sql) creates a new database and the first two roles. It stops with an error if the
database already exists.

## Looking at development data

Set up the read-only role once, after migrating:

```bash
npm run db:inspect:setup
```

Add this to `backend/.env`, with a password if your server requires one:

```
INSPECTION_DATABASE_URL=postgresql://eventora_inspector@localhost:5432/eventora_dev
```

Then run `npm run db:studio` and open <http://localhost:5556>. Studio still shows its edit buttons, but PostgreSQL refuses every change.

For SQL, use `psql -d eventora_dev -U eventora_inspector`. Name the `"User"` columns you want, because `SELECT *` includes the
hidden password column and is refused.

Don't run `prisma studio` directly. It uses the application role, so it shows password and token hashes, can edit data, listens
on all network interfaces.

To make a new column or table visible, add it to both [`inspection.sql`](../backend/db/inspection.sql) and
[`inspection.prisma`](../backend/db/inspection.prisma), then run the setup again. A test keeps the two in step.
