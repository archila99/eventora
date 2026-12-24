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
| `GET /events` | Public | Approved events with availability. Filters: `date`, `fromDate`, `status` |
| `GET /events/:id` | Public | One event with availability |
| `GET /events/:id/image` | Public | Image for older events with uploaded files. New events use bundled images |
| `POST /events` | Artist | Publish an event. No approval step |
| `GET /events/my/requests` | Artist | The artist's own events |
| `GET /events/:id/comments` | Public | The latest 200 comments |
| `POST /events/:id/comments` | Signed in | Comment, or reply using `parentId` |
| `DELETE /events/:id/comments/:commentId` | Signed in | Delete your own comment and its replies. Admins can delete any |

## Reservations and tickets

| Method and path | Access | Purpose |
|---|---|---|
| `POST /reservations` | Attendee, verified | Reserve one or two tickets: `eventId`, `quantity` |
| `GET /reservations/my` | Verified | Your reservations |
| `GET /reservations/:id` | Verified | One of your reservations |
| `POST /tickets/purchase/:reservationId` | Verified | Complete a simulated purchase of your own reservation |
| `GET /tickets/my` | Verified | Your purchased tickets |

## Venues and time slots

`/time-slots` has the same endpoints as `/locations`.

| Method and path | Access | Purpose |
|---|---|---|
| `GET /locations` | Public | Active venues |
| `GET /locations/:id` | Public | One venue |
| `GET /locations/all` | Admin | Active and inactive venues |
| `POST /locations` | Admin | Create |
| `PATCH /locations/:id` | Admin | Update |
| `DELETE /locations/:id` | Admin | Deactivate. The record is kept |

## Administration

| Method and path | Access | Purpose |
|---|---|---|
| `GET /admin/events` | Admin | All events with availability |
| `POST /admin/events/:id/cancel` | Admin | Delete an event with its reservations, tickets and comments |
| `PATCH /admin/events/:id/capacity` | Admin | Change capacity, between tickets taken and the venue's maximum |
| `GET /admin/reservations` | Admin | Reservations. Filter: `eventId` |
| `GET /admin/purchases` | Admin | Sold tickets. Filter: `eventId` |
| `POST /admin/tickets/:id/refund` | Admin | Mark a sold ticket as refunded. No money moves |
| `GET /admin/audit` | Admin | The latest 200 audit records. Filters: `entityType`, `entityId` |
| `GET /users` | Admin | Active users |
| `PATCH /admin/users/:id/deactivate` | Admin | Deactivate a user. Administrators can't be deactivated |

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
| 400 | Invalid input, or the action isn't allowed in the current state |
| 401 | Not signed in, or the session has ended |
| 403 | Wrong role, unverified account, not your comment, or an `Origin` that isn't allowed |
| 404 | Not found, or it belongs to someone else |
| 409 | Not enough tickets, or the email got an account during sign-up |
| 410 | The sign-up has expired |
| 413 | Request body too large |
| 415 | Request body is not JSON |
| 429 | Too many attempts. Wait for the `Retry-After` time |
| 503 | Database busy, or too many passwords to check, or no sign-up emails left today. Wait for the `Retry-After` time |
