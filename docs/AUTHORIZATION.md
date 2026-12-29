# Authorisation and content rules

Who may do what, what happens to events, comments and accounts, and how these rules hold when people act at the same time.
For sign-in see [AUTHENTICATION.md](AUTHENTICATION.md); for each endpoint see [API.md](API.md).

## How a change is authorised

```mermaid
flowchart LR
    R["Route: signed in? right role?"] --> T["Transaction starts"]
    T --> L["Lock account, then event and the rest"]
    L --> P["Policy decides on the locked rows"]
    P --> W["Change and audit record"]
    W --> C["Commit both, or neither"]
```

[`policy.ts`](../backend/src/lib/policy.ts) holds every rule as a small function without database access. Services call it **inside** the
transaction, on rows that are already locked. A person who loses their role or account a moment earlier is refused, even if the request
had passed the first check. The frontend hides controls by the same rules, but only the API enforces them.

## Permissions

| Action | Visitor | Attendee | Artist | Administrator |
|---|---|---|---|---|
| See public events and comments | Yes | Yes | Yes | Yes |
| Reserve and buy | | Yes, if verified | | |
| See bookings | | Own | Totals of own events | All |
| Publish events | | | Yes | |
| Edit title, description, image | | | Own, before the start | |
| Cancel an event | | | Own, before the start | Any, before the start |
| Hide and restore events | | | | Yes |
| See hidden events | | | Own, with the reason | All |
| Comment and reply | | Yes | Yes | Yes |
| Withdraw a comment | | Own | Own | Own |
| Hide and restore comments | | | | Yes |
| Manage venues, slots, capacity, refunds | | | | Yes |
| Deactivate and reactivate accounts | | | | Attendees and artists |
| Read the audit log | | | | Yes |

A deactivated account can do nothing. [`permissions.test.ts`](../backend/tests/permissions.test.ts) checks this for every endpoint and fails
when a new endpoint is missing from its table.

## Events

Two independent questions describe an event: does it take place, and can the public see it?

```mermaid
stateDiagram-v2
    state "Does it take place?" as A {
        [*] --> APPROVED: publish
        APPROVED --> CANCELLED: cancel, final
    }
    state "Can the public see it?" as B {
        [*] --> Public
        Public --> Hidden: moderator hides, or artist deactivated
        Hidden --> Public: no restriction left
    }
```

| | Cancelled | Hidden |
|---|---|---|
| Who | Its artist or an administrator, with a reason | Administrator with a reason, or automatically with the artist's account |
| Reversible | No | Yes |
| New reservations and purchases | Refused | Refused |
| Unpaid reservations | Released | Run out normally |
| Sold tickets | Marked refunded | Stay valid |
| Venue | Free again | Stays taken |
| Public page | Shown as cancelled | Not found, including image and comments |
| Ticket holders see | The reason | Title, date and venue, marked as unavailable |

**Refunds are simulated.** Purchases take no payment, so a refund only changes the ticket's status. Real payments would need a payment
provider, its confirmation of every refund, and handling of refunds that fail.

Moderation and account deactivation are stored separately. Lifting one never lifts the other, and restoring never brings back a
cancelled event or reopens one that has started.

Nothing is ever deleted. The application's database role has no `DELETE` right on events, comments, reservations or tickets.

## Event times

- Dates and time slots are **UK local time** (`Europe/London`), wherever the server or visitor is. The page shows them as entered.
- The exact start and end are calculated when an event is published, and stored in UTC. Booking, editing and cancelling stop at that start.
- A slot that ends at or before its start time ends the next day.
- When clocks go forward, times in the missing hour are refused. When they go back, the first of the two matching times counts.
- Neither a venue nor an artist can have two overlapping events. PostgreSQL enforces both, also for different time slots.
- Once an event uses them, a venue's name and a slot's name and times can't change, because tickets and past events show them. A venue's
  maximum can't go below the capacity of an upcoming event. Closing a venue only stops new events.

## Comments

| State | Public | Author | Administrator |
|---|---|---|---|
| Visible | Text and name | Same | Same |
| Withdrawn by its author, final | "Withdrawn" | "Withdrawn" | "Withdrawn" |
| Hidden by an administrator | "Hidden" | Text and reason | Text and reason |

- The comment keeps its place, so replies always stay.
- Authors can't undo moderation, and administrators can't restore a withdrawn comment.
- The API returns withdrawn text to nobody. Withdrawn and hidden text is deleted from the database after 90 days, and a hidden comment can't be restored after that. The audit log never contains comment text.
- Replies need a visible parent in the same event. Conversations go five levels deep, and a comment has at most 500 characters.
- Comments close when an event is cancelled or hidden. They stay open after it has taken place.

## Accounts

Deactivating an account ends its sessions and keeps its history:

- **Artists:** upcoming events are hidden, not cancelled. Past events stay visible.
- **Attendees:** unpaid reservations are released. Bought tickets are kept and not refunded.
- Repeating it changes nothing, so the first time and reason stay on record.

Reactivating needs a reason and a new login. It lifts only what the deactivation restricted: moderated events and comments stay
hidden, and released reservations don't come back. Administrator accounts can't be changed through the application.

**Closing an account for good** is a separate step that only an operator on the server can take, signed in as an administrator:

| State | Set by | Can be undone |
|---|---|---|
| Active | | |
| Deactivated | An administrator, on the Users page | Yes, at any time. Nothing else follows from it |
| Closing (`closureDueAt`) | `account.sh`, action `close` | Yes, for 30 days, by reactivating |
| Erased (`anonymisedAt`) | The nightly maintenance on that date, or `account.sh`, action `erase` | No |

The same command saves a copy of somebody's data or corrects a name or an email address. Nothing on the website can do that.

Erasing removes what identifies the person and keeps bookings, tickets and replies. An artist's upcoming events are cancelled, as if they had done it. [Deployment](../DEPLOYMENT.md#retention-and-erasure) has the details and limits.

## Limits

| Limit | Default | Setting |
|---|---|---|
| Upcoming events per artist | 20 | `MAX_UPCOMING_EVENTS_PER_ARTIST` |
| Upcoming events per artist at one venue | 10 | `MAX_UPCOMING_EVENTS_PER_VENUE` |
| Events posted in 24 hours, including cancelled ones | 10 | `MAX_NEW_EVENTS_PER_DAY` |
| How far ahead an event may be | 365 days | `MAX_DAYS_AHEAD` |
| Comments and replies in 10 minutes | 10 | `MAX_COMMENTS_PER_10_MINUTES` |
| Title, description, comment, reason | 100, 2,000, 500, 500 characters; most emoji count as two | Fixed |

They are counted in PostgreSQL under a lock or in a single statement, so parallel requests can't pass them. They slow down abuse by one
account. The [bot check](AUTHENTICATION.md#bot-check) makes many accounts expensive, not impossible.

## Lock order

Every transaction locks in this order and never goes back:

`User → Event → Reservation → Ticket → Location → TimeSlot → EventComment → EventPhoto`

Several rows of one kind are locked in ID order.

| Lock | Used for | Effect |
|---|---|---|
| Account, `FOR SHARE` | Any change a person makes | Deactivation waits; the person's other requests don't |
| Account, `FOR NO KEY UPDATE` | Deactivation, password change, publishing | One at a time per account |
| Event, `FOR UPDATE` | Booking, editing, cancelling, hiding | One at a time per event |
| Event, `FOR KEY SHARE` | Commenting | Cancelling and hiding wait; other comments don't |
| Venue, `FOR NO KEY UPDATE` | Publishing, changing the venue | One at a time per venue |
| Parent comment, `FOR SHARE` | Replying | Withdrawing and hiding wait |

What each operation locks, in this order:

| Operation | Account | Event | Then |
|---|---|---|---|
| Reserve | `SHARE` | `UPDATE` | |
| Purchase, refund | `SHARE` | `UPDATE` | Reservation `UPDATE` |
| Expiry worker | | `UPDATE` | Reservation `UPDATE` |
| Edit, hide, restore an event | `SHARE` | `UPDATE` | |
| Cancel an event | `SHARE` | `UPDATE` | Its active reservations `UPDATE` |
| Change capacity | `SHARE` | `UPDATE` | Venue `SHARE` |
| Publish | `NO KEY UPDATE` | | Venue `NO KEY UPDATE`, slot `SHARE` |
| Change a venue or slot | `SHARE` | | Venue or slot `NO KEY UPDATE` |
| Comment, reply | `SHARE` | `KEY SHARE` | Parent comment `SHARE` |
| Withdraw, hide, restore a comment | `SHARE` | | Comment `NO KEY UPDATE` |
| Deactivate, reactivate | Administrator `SHARE`, target `NO KEY UPDATE` | All affected, `UPDATE` | Active reservations `UPDATE` when deactivating |
| Close or erase an account | Administrator `SHARE`, target `NO KEY UPDATE` | All affected, `UPDATE` | Active reservations `UPDATE`, then comments |
| Log in, end all sessions, set a password | `NO KEY UPDATE` | | |

Tickets need no lock of their own, because they change only while their event is locked. Audit records refer to an account, which takes a
`KEY SHARE` lock that none of the locks above conflicts with.

**When something has to wait.** A lock wait ends after 2 seconds, with a 503 reply and `Retry-After`. If PostgreSQL still reports a deadlock or
serialisation failure, the transaction starts again, at most twice, and then also ends in 503. Nothing else is retried.

**Why publishing locks the venue.** With only a shared lock, two posts for the same place could both be inserted. Each then waited at the overlap
rule for the other to finish: a deadlock. Now the second post waits at the venue before it has saved anything. A test checks exactly where it
waits.

## Audit log

Each change is saved together with a record of who, what, when and why, or not at all. The application can only add records, not change or
delete them. They contain reasons, counts and old and new values, but no passwords, tokens, codes or comment text.

The `maintenance` service, which has its own rights, deletes records after 12 months. Erasing a person, or removing a text, empties the details of the records that could quote them. What happened, when and by whom stays.

## Known limits

- An administrator can both hide and restore, without a second person. There is no appeal process.
- Someone who opened an event before it was hidden keeps what their browser already loaded.
- Erasing an account doesn't remove names from visible comments and event texts. An operator has to read them.
- Reactivation makes an artist's upcoming events public again at once.
- Venue names can't be corrected after first use. Add a new venue instead.
- Lists for administrators are not paged, and the audit log shows the latest 200 records.
