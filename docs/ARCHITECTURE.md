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
| Frontend | [`frontend/src`](../frontend/src) | Pages, role-based navigation, signed-in state shared between tabs |
| Routes | [`backend/src/routes`](../backend/src/routes) | Validation, access checks, HTTP responses |
| Services | [`backend/src/services`](../backend/src/services) | Transactions: lock, decide, change, record |
| Policies | [`policy.ts`](../backend/src/lib/policy.ts) | Every permission rule, without database access |
| Email | [`backend/src/email`](../backend/src/email) | Templates, and delivery through Resend, a local folder or test memory |
| Expiry worker | [`expireReservations.ts`](../backend/src/jobs/expireReservations.ts) | Releases overdue reservations |
| Configuration | [`backend/src/config`](../backend/src/config) | Validates settings before anything else loads |
| Operator commands | [`backend/src/cli`](../backend/src/cli) | Migrations and creating the first administrator |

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
| Return 503 with `Retry-After` when the database is busy | Requests fail after a bounded wait instead of hanging |

The code is in [`bookingTransaction.ts`](../backend/src/lib/bookingTransaction.ts).

## Long lists

Events, bookings, comments and audit records are never deleted, so every list of them comes [one page at a time](API.md#lists).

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

The worker runs at startup and every minute, handling up to 200 overdue reservations each time. Purchase makes the same check,
so an expired reservation can't be bought while it waits for the worker. Several workers can run at once: each re-checks the
reservation under lock, so only one expires it.

## Defence in the database

CHECK constraints and unique indexes reject some invalid states even if application code is wrong. For example, one attendee
can't have two active reservations for an event, and a sold ticket must have an owner. See
[DATABASE.md](DATABASE.md#constraints-and-indexes).

## Known limits

- **Total capacity is enforced by the protocol, not by a constraint.** Any new code that changes tickets must follow it.
- A very popular event is handled one booking at a time. Throughput has not been benchmarked.
- An overdue reservation keeps its tickets until the worker or a purchase attempt expires it.
- The two-ticket limit is also enforced by the protocol. The database guarantees only one active reservation.
- Testing used a single PostgreSQL server and one API process, not failover or several API servers.
