# Architecture

How Eventora is built, and why. For tables and roles see [DATABASE.md](DATABASE.md); for sign-in and permissions see
[AUTHENTICATION.md](AUTHENTICATION.md).

## Components

```mermaid
flowchart TD
    UI["React single-page app"] -->|"JSON over HTTP"| API["Express REST API"]
    API --> MW["Authentication, role checks and Zod validation"]
    MW --> SVC["Services: booking, sign-up, events"]
    JOB["Reservation expiry worker"] --> SVC
    SVC --> PRISMA["Prisma ORM"]
    PRISMA --> PG[("PostgreSQL")]
```

| Part | Where | Responsibility |
|---|---|---|
| Frontend | [`frontend/src`](../frontend/src) | Pages, role-based navigation, signed-in state shared between tabs |
| Routes | [`backend/src/routes`](../backend/src/routes) | Validation, access checks, HTTP responses |
| Services | [`backend/src/services`](../backend/src/services) | Business rules and transactions |
| Email | [`backend/src/email`](../backend/src/email) | Templates, and delivery through Resend, a local folder or test memory |
| Expiry worker | [`expireReservations.ts`](../backend/src/jobs/expireReservations.ts) | Releases overdue reservations |
| Configuration | [`backend/src/config`](../backend/src/config) | Validates settings before anything else loads |
| Operator commands | [`backend/src/cli`](../backend/src/cli) | Migrations and creating the first administrator |

The expiry worker is a timer inside the API process, not a separate service. Simple reads query Prisma directly from the
routes; every operation that changes ticket inventory goes through
[`bookingService.ts`](../backend/src/services/bookingService.ts).

## The booking problem

Suppose an event has one ticket left and two people reserve at the same moment. If each request counts the sold tickets
and then inserts its own, both can see one free place and both succeed. Putting the two steps in a transaction doesn't
prevent this at PostgreSQL's default isolation level, because neither transaction sees the other's uncommitted rows.

## Booking protocol

Reserving, purchasing, expiring, refunding, changing capacity and cancelling an event all follow one protocol:

1. Start a transaction and set a 2-second lock timeout.
2. Lock the event row with `SELECT ... FOR UPDATE`.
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

Different events don't block each other. Always locking the event first reduces the chance of deadlock.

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

## Reservation lifecycle

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: reserve
    ACTIVE --> CONVERTED: purchase in time
    ACTIVE --> EXPIRED: deadline passed
    CONVERTED --> [*]
    EXPIRED --> [*]
```

A ticket moves from `RESERVED` to `SOLD` or `EXPIRED`, and an administrator can change `SOLD` to `REFUNDED`. Only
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
- Creating an event checks the artist's schedule before inserting, without a lock. The database prevents two events in one venue slot, but not one artist booking two venues at the same moment.
- Records for non-booking actions, such as creating an event or comment, are written after the change rather than in the same transaction. Creating the first administrator is an exception.
- Cancelling an event deletes it with its reservations and tickets; only audit records remain.
- Testing used a single PostgreSQL server and one API process, not failover or several API servers.
