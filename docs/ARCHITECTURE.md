# Architecture

How Eventora is built, and why. For tables and roles see [DATABASE.md](DATABASE.md), for sign-in
[AUTHENTICATION.md](AUTHENTICATION.md), and for permissions, moderation and event rules [AUTHORIZATION.md](AUTHORIZATION.md).

## Components

```mermaid
flowchart TD
    UI["React single-page app"] -->|"JSON over HTTP"| API["Express REST API"]
    API --> MW["Authentication, role checks and Zod validation"]
    MW --> SVC["Services: booking, events, comments, accounts"]
    JOB["Reservation expiry worker"] --> SVC
    SVC --> PRISMA["Prisma ORM"]
    PRISMA --> PG[("PostgreSQL")]
```

| Part | Where | Responsibility |
|---|---|---|
| Frontend | [`frontend/src`](../frontend/src) | Pages, role-based navigation, signed-in state shared between tabs. See [Frontend](FRONTEND.md) |
| Routes | [`backend/src/routes`](../backend/src/routes) | Validation, access checks, HTTP responses |
| Services | [`backend/src/services`](../backend/src/services) | Transactions: lock, decide, change, record |
| Policies | [`policy.ts`](../backend/src/lib/policy.ts) | Every permission rule, without database access |
| Email | [`backend/src/email`](../backend/src/email) | Templates, and delivery through Resend, a local folder or test memory |
| Expiry worker | [`expireReservations.ts`](../backend/src/jobs/expireReservations.ts) | Releases overdue reservations |
| Configuration | [`backend/src/config`](../backend/src/config) | Validates settings before anything else loads |
| Operator commands | [`backend/src/cli`](../backend/src/cli) | Migrations, the first administrator, closing accounts and the nightly retention |

The expiry worker is a timer inside the API process, not a separate service. Simple reads query Prisma directly from the
routes. Every change goes through a service, and ticket inventory changes only in
[`bookingService.ts`](../backend/src/services/bookingService.ts).

## The booking problem

Suppose an event has one ticket left and two people reserve at the same moment. If each request counts the sold tickets
and then inserts its own, both can see one free place and both succeed. Putting the two steps in a transaction doesn't
prevent this at PostgreSQL's default isolation level, because neither transaction sees the other's uncommitted rows.

## Booking protocol

Reserving, purchasing, expiring, refunding, changing capacity and cancelling an event all follow one protocol:

1. Start a transaction and set a 2-second lock timeout.
2. Lock the account of the person, then the event row with `SELECT ... FOR UPDATE`.
3. Lock any affected reservation rows, in a fixed order.
4. Read the current state again, now that nobody else can change it.
5. Check the rules, write the changes, and write the audit record.
6. Commit, then respond.

```mermaid
sequenceDiagram
    participant A as Alice
    participant B as Bob
    participant DB as PostgreSQL
    Note over DB: One ticket left
    A->>DB: Lock event row
    DB-->>A: Locked
    B->>DB: Lock event row
    Note over B,DB: Bob waits
    A->>DB: Count tickets, insert reservation and audit
    A->>DB: Commit
    DB-->>B: Locked
    B->>DB: Count tickets again
    DB-->>B: None left
    B->>DB: Roll back (HTTP 409)
```

Different events don't block each other. One [lock order](AUTHORIZATION.md#lock-order) for every kind of change prevents deadlocks between them.

**What Eventora implements:** the lock order, the re-check after locking, the rules, and which errors are retried.
**What PostgreSQL provides:** row locks, atomic commit and rollback, deadlock detection and constraint enforcement.
**What Prisma provides:** the transaction API, connection pool and parameterised queries. The locks are raw SQL sent through Prisma.

### Design decisions

| Decision | Reason |
|---|---|
| Lock rows instead of using `SERIALIZABLE` | Contention is on one known row, so waiting is simpler than handling serialisation failures |
| `READ COMMITTED` for booking changes | After the wait, the next query sees what the previous transaction committed |
| `REPEATABLE READ` for availability pages | Capacity and ticket counts come from the same snapshot |
| Use `clock_timestamp()` for deadlines | `CURRENT_TIMESTAMP` is fixed when the transaction starts, so it would be stale after a lock wait |
| Commit an expiry before reporting it | Throwing an error inside the transaction would undo the expiry |
| Write the audit record in the same transaction | A booking change and its record are saved together or not at all |
| Retry only deadlocks and serialisation failures | At most twice. An unclear commit result is never retried, to avoid booking twice |
| Return 503 with `Retry-After` when the database is busy or out of reach | Requests fail after a bounded wait instead of hanging |

The code is in [`bookingTransaction.ts`](../backend/src/lib/bookingTransaction.ts).

## Long lists

Events, bookings and comments are never deleted, and audit records stay for a year, so every list of them comes [one page at a time](API.md#lists).

- **Cursors instead of page numbers.** A page starts after the last record of the previous one, compared by time and ID. With page numbers,
  every new booking would shift the list, so an administrator would see some records twice and miss others. A late page would also
  cost more than an early one. In exchange, nobody can jump to page 37: visitors use "Load more", administrators "Previous" and "Next".
- **The database does the work.** It filters, sorts and stops after one page, using [indexes](DATABASE.md#indexes-for-lists).
  It also gets one record more than needed, which tells whether there is another page without counting.
- **Tickets are counted per page.** One query counts the tickets of the events on the page, in the same `REPEATABLE READ` snapshot as the
  events. The number of queries does not depend on the number of events.
- **One pass over the counts.** The totals go into a map first. Searching the list of totals again for every event, as before, took time in
  proportion to events × totals. Now it is events + totals.

A page is consistent in itself, but two pages are read at different moments. The rules are in the [API documentation](API.md#lists), the code is
in [`paging.ts`](../backend/src/lib/paging.ts), and the measurements are in [Performance](PERFORMANCE.md).

## Reservation lifecycle

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: reserve
    ACTIVE --> CONVERTED: purchase in time
    ACTIVE --> EXPIRED: deadline passed
    ACTIVE --> CANCELLED: event cancelled or account deactivated
    CONVERTED --> [*]
    EXPIRED --> [*]
    CANCELLED --> [*]
```

A ticket moves from `RESERVED` to `SOLD`, `EXPIRED` or `CANCELLED`. A `SOLD` ticket becomes `REFUNDED` when its event is cancelled or an
administrator refunds it. Refunds are simulated. Only
`RESERVED` and `SOLD` tickets count towards capacity and the two-ticket limit.

Nothing depends on the worker being on time:

- **Purchases** check the deadline themselves, so an expired reservation can't be bought.
- **New reservations** first expire overdue ones of the same event, under the event's lock: the customer's own, then the ten oldest. Each
  frees at least one ticket, so that is enough to decide about two.
- **Availability** leaves overdue reservations out.

The worker cleans up the rest, at startup and every minute. It goes from event to event in transactions of up to 25 reservations. An event that
is locked is skipped until the next run, so it delays no other. All it needs to know is in the database, so after a crash it simply continues.
Several workers can run at once: each re-checks under the event's lock, so every reservation expires, and is recorded, exactly once.

## Lost replies

A connection can break after the server saved a change. The browser then doesn't know what happened, so it asks: after a failed reservation it
looks for an active one, and after a failed purchase it reads the reservation. Repeating either request is safe, as the
[API](API.md#reservations-and-tickets) describes. There are no idempotency keys: the reservation itself is the key.

## Failures and shutting down

| Situation | What happens |
|---|---|
| Slow query | Ended after 10 seconds. Waiting for a lock ends after 2 seconds in bookings and 5 elsewhere |
| Database out of reach or frozen | Connecting is given up after 5 seconds and a silent connection after 20. The reply is 503 with `Retry-After`. The server reconnects by itself |
| Frozen transaction | PostgreSQL ends it after 15 seconds, which frees its locks |
| `SIGTERM` or `SIGINT` | No new requests or background runs. Those under way finish, then the database is disconnected and the process ends with 0. After 15 seconds it ends anyway with 1, and PostgreSQL undoes what was not committed |

The limits are in [`databaseUrl.ts`](../backend/src/lib/databaseUrl.ts); each can be changed in the parameters of `DATABASE_URL`.

## Log

The server writes one line per event to its output, as JSON in production. There is no log service and no tracing.

- **Requests:** ID, method, route, status and duration. The route is the pattern, such as `/api/events/:id`, never the real address, because
  that can hold search terms. Successful health checks are left out.
- **Everything else:** start and shutdown, retried transactions, a busy or lost database, failed jobs, failed emails and unexpected errors.
- **Never:** request bodies, search terms, cookies, codes, tokens, passwords or email addresses. PostgreSQL quotes the row in some errors; that part is removed.

## Defence in the database

CHECK constraints and unique indexes reject some invalid states even if application code is wrong. For example, one attendee
can't have two active reservations for an event, and a sold ticket must have an owner. See
[DATABASE.md](DATABASE.md#constraints-and-indexes).

## Known limits

- **Total capacity is enforced by the protocol, not by a constraint.** Any new code that changes tickets must follow it.
- A very popular event is handled one booking at a time. Throughput has not been benchmarked.
- Changing an event's capacity still counts overdue reservations until they are expired, at most a minute or so.
- Search reads every matching event instead of using a text index. That is fast enough for thousands of events, not for millions.
- The two-ticket limit is also enforced by the protocol. The database guarantees only one active reservation.
- Testing used a single PostgreSQL server and one API process, not failover or several API servers.
