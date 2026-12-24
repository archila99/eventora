# Authentication and access

> **Email verification is not real yet.** Eventora sends no email. The sign-up code is returned by the API and shown on
> screen, so it does not prove that someone owns the address. This is the main reason the application is not public.

## Registration

1. The user submits a name, email, password and role. Only `USER` and `ARTIST` are accepted.
2. The API stores a pending sign-up with a bcrypt hash of the password and of a random 6-digit code. No account exists yet.
3. The code is shown on screen and expires after 5 minutes.
4. A correct code creates the account, then signs the user in. Each pending sign-up can create only one account.

## Sessions

| | Access token | Refresh token |
|---|---|---|
| Format | JWT containing user ID, email and role | 48 random bytes |
| Default lifetime | 15 minutes | 7 days |
| Kept in the browser | `localStorage` | `HttpOnly` cookie |
| Kept in the database | No | Only as an HMAC-SHA256 hash |

Each refresh token works once. `POST /api/auth/refresh` locks its row, revokes it and issues a replacement, so if several
requests use the same token at once, only one succeeds. The frontend renews an expired access token automatically.

Logging out revokes the refresh token and removes the access token from the browser. Production cookies are also `Secure` and
`SameSite=None`, so they need HTTPS.

## Permissions

| Role | Granted by |
|---|---|
| `USER` | Registration |
| `ARTIST` | Registration |
| `ADMIN` | `npm run admin:create` only |

[`auth.ts`](../backend/src/middleware/auth.ts) checks the access token and role on protected routes. Reserving also checks the
attendee's current role, account status and verification in the database, and purchasing checks status and verification. The frontend
hides pages by role, but only the API enforces access.

**A role change or deactivation can take up to 15 minutes to reach every endpoint**, because most routes trust the role in the
access token until it expires. A deactivated user is refused immediately when logging in, refreshing, reserving or purchasing.

## Administrators

The first administrator is created from a terminal by someone with server access:

- The password is typed at a hidden prompt, never passed as an argument.
- It needs at least 14 characters and at most 72 bytes, bcrypt's limit. Predictable passwords are refused.
- The command refuses to run once any administrator exists, even a deactivated one.
- A database lock stops two simultaneous runs from both succeeding, and the account and audit record are saved together.

If the administrator is locked out, follow [administrator recovery](../DEPLOYMENT.md#administrator-recovery).

## Configuration checks

The server refuses to start with missing, short, identical or placeholder signing secrets. Error messages name the setting but
never show its value. Production also requires an exact HTTPS frontend address.

## Not implemented yet

- Delivering verification codes by email
- Password reset. The "Forgot password" page only explains that it is unavailable
- Limits on repeated login, sign-up and code attempts
- Stronger password rules for ordinary accounts, which need only 6 characters
- A second administrator, or a dedicated recovery command

The [roadmap](../README.md#roadmap) covers these.
