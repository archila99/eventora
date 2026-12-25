# API

Every path below starts with `/api`. Requests and responses use JSON. Signing in sets an `HttpOnly` session
cookie, which protected endpoints require.

Requests that change anything must also send an `Origin` header equal to `FRONTEND_URL`. Browsers do this themselves; tools such as
curl must add it.

**Access** is one of:

- **Public**: no sign-in
- **Signed in**: any valid session
- **Verified**: signed in, with a verified account
- **Attendee**, **Artist** or **Admin**: that role only

## Authentication

| Method and path | Access | Purpose |
|---|---|---|
| `POST /auth/register` | Public | Start sign-up and email a code. Sets a sign-up cookie |
| `GET /auth/register` | Sign-up cookie | The unfinished sign-up of this browser, or `null` |
| `POST /auth/register/resend` | Sign-up cookie | Email a new code |
| `POST /auth/register/verify` | Sign-up cookie | Submit `code` to create the account and sign in |
| `POST /auth/login` | Public | Sign in |
| `POST /auth/logout` | Public | End the current session, if there is one |
| `POST /auth/password/forgot` | Public | Email a reset link to `email`, if it has an account. Always the same reply |
| `POST /auth/password/reset` | Public | Set `password` using the `token` from the link |
| `POST /auth/password/change` | Signed in | Change password: `currentPassword`, `newPassword` |
| `GET /auth/sessions` | Signed in | The user's active sessions |
| `DELETE /auth/sessions/:id` | Signed in | End one of them |
| `POST /auth/logout-everywhere` | Signed in | End all of them |
| `GET /auth/me` | Signed in | The current user |

## Lists

A list that can grow without limit comes in pages:

```json
{ "items": [], "nextCursor": "MjAyNy0wMS0wMVQx…" }
```

| Parameter | Meaning |
|---|---|
| `limit` | Records per page, from 1 to 100. Each list has its own default |
| `cursor` | The `nextCursor` of the previous page. Without it, the first page |

- **The end:** `nextCursor` is `null` on the last page. There is no total, because counting everything would cost more than the page itself.
- **Not paged:** venues and time slots. Only administrators add them, and forms need the whole list.
- **Order:** by time, then by ID, so records with equal times never swap places. The order can't be chosen.
- **Same filters:** send the filters again with every page. A cursor is only a position. It holds no filters and gives no
  access: each page checks permissions and visibility again.
- **Invalid values** are refused with status 400. A `limit` above the maximum is not lowered silently.

Pages are read at different moments, so together they are not a snapshot. A record that stays unchanged appears exactly once. One
that is added before your position does not appear until you start again, and one that is hidden, cancelled or no longer matches is left out.

## Events and comments

### Finding events

| Parameter of `GET /events` | Meaning |
|---|---|
| `when` | `upcoming` (default): not started yet, the next one first. `past`: already started, the latest first |
| `date`, `fromDate` | Only events on this UK date, or from it on. `YYYY-MM-DD` |
| `status` | `APPROVED` (default) or `CANCELLED`. Cancelled events are listed only while they would have been upcoming |

Hidden events, and those of deactivated artists, are never listed.

| Method and path | Access | Purpose |
|---|---|---|
| `GET /events` | Public | [Paged](#lists): 24 public events with availability. See [Finding events](#finding-events) |
| `GET /events/:id` | Public | One event. Hidden ones are found only by their artist and admins, with the reason |
| `GET /events/:id/image` | Public | Image for older events with uploaded files. New events use bundled images |
| `POST /events` | Artist | Publish an event. No approval step |
| `PATCH /events/:id` | Artist | Change `title`, `description` or `imageUrl` of your own event before it starts |
| `POST /events/:id/cancel` | Artist | Cancel your own event for good, before it starts. Needs a `reason` |
| `GET /events/my/requests` | Artist | [Paged](#lists), 50. The artist's own events in every state, with ticket totals |
| `GET /events/:id/comments` | Public | [Paged](#lists), 200 at most, latest first. A reply can come on an earlier page than its parent. `state` is `VISIBLE`, `HIDDEN` or `WITHDRAWN` |
| `POST /events/:id/comments` | Signed in | Comment, or reply using `parentId` |
| `DELETE /events/:id/comments/:commentId` | Signed in | Withdraw your own comment. Its replies stay |

## Reservations and tickets

| Method and path | Access | Purpose |
|---|---|---|
| `POST /reservations` | Attendee, verified | Reserve one or two tickets: `eventId`, `quantity` |
| `GET /reservations/my` | Attendee, verified | [Paged](#lists), 50. Your reservations, latest first |
| `GET /reservations/:id` | Attendee, verified | One of your reservations |
| `POST /tickets/purchase/:reservationId` | Attendee, verified | Complete a simulated purchase of your own reservation |
| `GET /tickets/my` | Attendee, verified | [Paged](#lists), 50. Every ticket you bought, including refunded ones, latest first |

## Venues and time slots

`/time-slots` has the same endpoints as `/locations`.

| Method and path | Access | Purpose |
|---|---|---|
| `GET /locations` | Public | Active venues |
| `GET /locations/:id` | Public | One venue. Inactive ones are found only by admins |
| `GET /locations/all` | Admin | Active and inactive venues |
| `POST /locations` | Admin | Create |
| `PATCH /locations/:id` | Admin | Update. Names and slot times that events already use can't change |
| `DELETE /locations/:id` | Admin | Deactivate. The record is kept |

## Administration

| Method and path | Access | Purpose |
|---|---|---|
| `GET /admin/events` | Admin | [Paged](#lists), 50. Events in every state with availability. Filter `when`: `upcoming`, `past` or `all` (default) |
| `POST /admin/events/:id/cancel` | Admin | Cancel any event for good, before it starts. Needs a `reason` |
| `POST /admin/events/:id/hide` | Admin | Hide an event from the public. Needs a `reason` |
| `POST /admin/events/:id/restore` | Admin | Undo that. Needs a `reason` |
| `POST /admin/comments/:id/hide` | Admin | Hide a comment. Needs a `reason` |
| `POST /admin/comments/:id/restore` | Admin | Undo that. Needs a `reason` |
| `PATCH /admin/events/:id/capacity` | Admin | Change capacity, between tickets taken and the venue's maximum |
| `GET /admin/reservations` | Admin | [Paged](#lists), 50. Reservations, latest first. Filter: `eventId` |
| `GET /admin/purchases` | Admin | [Paged](#lists), 50. Sold and refunded tickets, latest reservation first. Filter: `eventId` |
| `POST /admin/tickets/:id/refund` | Admin | Mark a sold ticket as refunded. No money moves |
| `GET /admin/audit` | Admin | [Paged](#lists), 50. Audit records, latest first. Filters: `entityType`, `entityId` |
| `GET /users` | Admin | [Paged](#lists), 50. Accounts, newest first. Filter `status`: `active` (default), `deactivated` or `all` |
| `PATCH /admin/users/:id/deactivate` | Admin | Deactivate an attendee or artist, with an optional `reason`. Repeating it changes nothing |
| `PATCH /admin/users/:id/reactivate` | Admin | Undo that. Needs a `reason`. The person has to log in again |

## Health

| Method and path | Access | Purpose |
|---|---|---|
| `GET /health` | Public | The API is running. Also available as `/health`, without `/api` |
| `GET /health/db` | Public | The database is reachable |
| `GET /health/storage` | Public | Fixed information message |

## Errors

Errors have an `error` field: a message, or field details for some validation failures.

| Status | Meaning |
|---|---|
| 400 | Invalid input, such as a date that doesn't exist or a missing reason |
| 401 | Not signed in, or the session has ended |
| 403 | Wrong role, unverified account, not your event or comment, or an `Origin` that isn't allowed |
| 404 | Not found, hidden from you, or it belongs to someone else |
| 409 | Not possible in the current state: too few tickets, event started or cancelled, venue taken, already hidden, and so on |
| 410 | The sign-up has expired |
| 413 | Request body too large |
| 415 | Request body is not JSON |
| 429 | Too many attempts, comments or new events. Wait for the `Retry-After` time |
| 503 | Database busy, or too many passwords to check, or no sign-up emails left today. Wait for the `Retry-After` time |
