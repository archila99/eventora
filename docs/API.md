# API

Every path below starts with `/api`. Requests and responses use JSON. Protected endpoints expect
`Authorization: Bearer <access token>`.

**Access** is one of:

- **Public**: no sign-in
- **Signed in**: any valid access token
- **Verified**: signed in, with a verified account
- **Attendee**, **Artist** or **Admin**: that role only

## Authentication

| Method and path | Access | Purpose |
|---|---|---|
| `POST /auth/register` | Public | Start sign-up. Returns a `sessionId` and, for now, the code itself |
| `POST /auth/verify-otp` | Public | Submit `sessionId` and `code` to create the account and sign in |
| `POST /auth/login` | Public | Sign in |
| `POST /auth/refresh` | Refresh cookie | Replace the refresh token and get a new access token |
| `POST /auth/logout` | Public | Revoke the refresh token, if one is sent |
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
| `POST /tickets/send-verification-code/:reservationId` | Verified | Left from an earlier flow. Verified accounts are told to skip it |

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
| 401 | Not signed in, or the token is invalid or expired |
| 403 | Wrong role, unverified account, or not your comment |
| 404 | Not found, or it belongs to someone else |
| 409 | Not enough tickets, or the email is already registered |
| 503 | Database busy. Wait for the `Retry-After` time, then try again |

## Known issues

- Public event responses include the artist's email address as well as their name.
- A request body that isn't valid JSON returns 500 instead of 400.
