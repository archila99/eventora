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

## Events and comments

| Method and path | Access | Purpose |
|---|---|---|
| `GET /events` | Public | Public events with availability. Filters: `date`, `fromDate`, and `status`: `APPROVED` (default) or `CANCELLED` |
| `GET /events/:id` | Public | One event. Hidden ones are found only by their artist and admins, with the reason |
| `GET /events/:id/image` | Public | Image for older events with uploaded files. New events use bundled images |
| `POST /events` | Artist | Publish an event. No approval step |
| `PATCH /events/:id` | Artist | Change `title`, `description` or `imageUrl` of your own event before it starts |
| `POST /events/:id/cancel` | Artist | Cancel your own event for good, before it starts. Needs a `reason` |
| `GET /events/my/requests` | Artist | The artist's own events in every state, with ticket totals |
| `GET /events/:id/comments` | Public | The latest 200 comments. `state` is `VISIBLE`, `HIDDEN` or `WITHDRAWN` |
| `POST /events/:id/comments` | Signed in | Comment, or reply using `parentId` |
| `DELETE /events/:id/comments/:commentId` | Signed in | Withdraw your own comment. Its replies stay |

## Reservations and tickets

| Method and path | Access | Purpose |
|---|---|---|
| `POST /reservations` | Attendee, verified | Reserve one or two tickets: `eventId`, `quantity` |
| `GET /reservations/my` | Attendee, verified | Your reservations |
| `GET /reservations/:id` | Attendee, verified | One of your reservations |
| `POST /tickets/purchase/:reservationId` | Attendee, verified | Complete a simulated purchase of your own reservation |
| `GET /tickets/my` | Attendee, verified | Every ticket you bought, including refunded ones |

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
| `GET /admin/events` | Admin | All events with availability |
| `POST /admin/events/:id/cancel` | Admin | Cancel any event for good, before it starts. Needs a `reason` |
| `POST /admin/events/:id/hide` | Admin | Hide an event from the public. Needs a `reason` |
| `POST /admin/events/:id/restore` | Admin | Undo that. Needs a `reason` |
| `POST /admin/comments/:id/hide` | Admin | Hide a comment. Needs a `reason` |
| `POST /admin/comments/:id/restore` | Admin | Undo that. Needs a `reason` |
| `PATCH /admin/events/:id/capacity` | Admin | Change capacity, between tickets taken and the venue's maximum |
| `GET /admin/reservations` | Admin | Reservations. Filter: `eventId` |
| `GET /admin/purchases` | Admin | Sold and refunded tickets. Filter: `eventId` |
| `POST /admin/tickets/:id/refund` | Admin | Mark a sold ticket as refunded. No money moves |
| `GET /admin/audit` | Admin | The latest 200 audit records. Filters: `entityType`, `entityId` |
| `GET /users` | Admin | Accounts. Filter `status`: `active` (default), `deactivated` or `all` |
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
