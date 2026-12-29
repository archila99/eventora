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
    Event ||--o| EventPhoto : shows
    Reservation |o--o{ Ticket : holds
```

`SignupChallenge` holds sign-ups that are not verified yet, for at most an hour. `PasswordResetToken` holds reset links, and
`AuthThrottle` counts attempts. `VerificationCode` belongs to an earlier purchase confirmation step that was removed. Nothing creates
its rows any more, and the booking code clears old ones.

## Constraints and indexes

| Rule | Enforced by |
|---|---|
| Event capacity is above zero | CHECK `Event_capacity_positive` |
| A reservation is for one or two tickets | CHECK `Reservation_quantity_range` |
| Reservation and ticket statuses are known values | CHECK `Reservation_status_valid`, `Ticket_status_valid` |
| A sold ticket has an owner and a purchase time | CHECK `Ticket_sold_owner` |
| One active reservation per attendee and event | Partial unique index `Reservation_one_active_user_event` |
| A venue, and an artist, has one event at a time | Exclusion constraints `Event_venue_free`, `Event_artist_free` |
| An event ends after it starts | CHECK `Event_times_ordered` |
| A cancelled event has a time, a person and a reason | CHECK `Event_cancellation_complete` |
| A hidden event or comment has a time, a person and a reason | CHECK `Event_hiding_complete`, `EventComment_hiding_complete` |
| Cancelled reservations and refunds have a known reason | CHECK `Reservation_cancellation_reason`, `Ticket_refund_details` |
| Slot times exist and differ; venues have room | CHECK `TimeSlot_times_valid`, `Location_capacity_positive` |
| Events, comments, reservations and tickets can't lose what they refer to | Foreign keys with `ON DELETE RESTRICT` |
| One account per email address | Unique index on `User` |
| Roles are known values | CHECK `User_role_valid` |
| Email addresses are stored in lowercase | CHECK `User_email_normalised` |

Five more indexes support the booking and expiry queries, and three the [lists](#indexes-for-lists). All of these rules are checked against a real database by
[`database.test.ts`](../backend/tests/database.test.ts).

## Indexes for lists

| Index | Serves | Why this one |
|---|---|---|
| `Event_startsAt_id_idx` (`startsAt`, `id`) | Public and administrator event lists | Many events start at the same time, so the ID is part of it. It is not limited to public events, because administrators list the others too |
| `Reservation_userId_createdAt_idx` (`userId`, `createdAt`) | One customer's reservations | The older index starts with the event, so it can't find a customer |
| `AuditLog_createdAt_idx` (`createdAt`) | The latest audit records | Adding the ID made it eight times larger in the tests and saved 0.04 ms |

Administrator lists of all reservations, purchases and accounts have no index of their own. Reading them takes 1 to 25 ms with 200,000 reservations, only
administrators do it, and every index takes space and has to be kept up to date.

## Migrations, not `db push`

`prisma db push` copies `schema.prisma` to the database without recording a migration. Prisma's schema language can't express
the CHECK constraints, exclusion constraints or the partial index above, so a database made that way silently lacks them. Use:

```bash
npm run db:migrate
```

This applies pending migrations as the schema owner, then gives the application role exactly the access listed in
[`runtimeRole.ts`](../backend/src/db/runtimeRole.ts). It fails if a new table isn't listed there.

The migration `20261224160000_drop_unused_auth_tables` permanently deletes six old authentication tables. They hold only old login
tokens, expired codes and unfinished sign-ups. To keep a copy, run `pg_dump` before migrating a database that was used before Phase 2.

The first four migrations dated `20261225` belong to Phase 3. They only add columns and rules, and keep every row. They install the PostgreSQL
extension `btree_gist`, which the schema owner may do since PostgreSQL 13. Existing event dates and times are read as UK local time. If a row breaks a
new rule, for example two overlapping events at one venue, that migration changes nothing and names the rule. Correct the row, then:

```bash
cd backend
DATABASE_URL=<owner URL> npx prisma migrate resolve --rolled-back <migration name>
cd .. && npm run db:migrate
```

[`upgrade.test.ts`](../backend/tests/upgrade.test.ts) rehearses all of this on a filled Phase 2 database. The previous version of the application
can't publish events on the new schema, so going back means restoring the backup.

The migration `20261229200000_event_photos` adds the table `EventPhoto`, with uploaded photos as WebP of at most 2 MB. It changes no existing row. A photo is
deleted when it is replaced, when its artist is erased, or a day after an upload that no event used.

The migration `20261227160000_account_closure` adds two empty columns to `User`, two rules and an index. It changes no row. The rule `User_anonymised_complete` refuses an account marked as erased that still
has a name, address or password. An older version of the application can run on the new schema, but doesn't know closed accounts.

### The list indexes

`20261225220000_list_indexes` only adds the three indexes above. No row or rule changes, and the previous version of the application works with them.

- **Locks:** each table can be read but not changed from the start of its index until the migration ends. That took about 0.25 seconds with 200,000 reservations and
  400,000 audit records on a laptop. Bookings wait that long, and get a 503 answer after 2 seconds. In a test with 50 customers booking at the same time, none failed and the slowest took 0.27 seconds. Run it at a quiet moment.
- **If it fails,** PostgreSQL undoes all of it. Find the cause, mark it with `migrate resolve --rolled-back` as above, and run it again.
- **To go back,** remove the indexes as `eventora_migrator`: `DROP INDEX "Event_startsAt_id_idx", "Reservation_userId_createdAt_idx", "AuditLog_createdAt_idx";`
  The application then works as before, only slower.

A much larger database should build them with `CREATE INDEX CONCURRENTLY` instead, which doesn't block changes.

To change the schema:

1. Edit `schema.prisma`, then write the SQL by hand or draft it with `npx prisma migrate diff`.
2. Review it and save it in a new migration folder. Never edit an applied migration.
3. List any new table in `runtimeRole.ts`.

`migrate diff` currently also proposes dropping the old `VerificationCode.code` column. Leave that out.

## Backup and recovery

This is for development. Production has [scripts of its own](../deploy/RUNBOOK.md#18-set-up-nightly-backups).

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
| `eventora_migrator` | Migrations, the nightly retention, and closing accounts. Never the running application | Owns the database and its schema |
| `eventora_app` | The running application | Read and write the data each table needs. Cannot change the schema or delete business records, and can only read and add to the audit log |
| `eventora_inspector` | A developer, in `eventora_dev` only | Read eight tables, without password hashes, tokens or codes |

The application can delete only sessions, sign-ups, reset links, attempt counters and old verification codes. Users, venues, events, comments,
reservations and tickets can only change state. Deleting a user would also delete their sessions and reset links, but only the schema
owner can do that.

None of the roles is a superuser. In production, the application refuses to start if its role could change the schema.

## Separate databases

| Purpose | Name | Protection |
|---|---|---|
| Development | `eventora_dev` | The only database the demo seed and inspection setup accept |
| Automated tests | `eventora_test_*` | The test runner also requires a specific database comment, and refuses the configured development database |
| Production | `eventora` | The seed refuses to run; development and test names are rejected at startup |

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
