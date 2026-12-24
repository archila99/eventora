# Authentication and access

> **Email verification is not real yet.** Eventora sends no email. The sign-up code is returned by the API and shown on
> screen, so it does not prove that someone owns the address. This is the main reason the application is not public.

## Registration

1. The user submits a name, email, password and role. Only `USER` and `ARTIST` are accepted.
2. The API stores a pending sign-up with a bcrypt hash of the password and of a random 6-digit code. No account exists yet.
3. The code is shown on screen and expires after 5 minutes.
4. A correct code creates the account, then signs the user in. Each pending sign-up can create only one account.

## Sessions

Signing in creates a row in the `Session` table and gives the browser one cookie containing 32 random bytes. The database stores
only a SHA-256 hash of them, and scripts in the page can't read the cookie.

| | Attendees and artists | Administrators |
|---|---|---|
| Ends after no use for | 7 days | 1 hour |
| Always ends after | 30 days | 12 hours |

- Every protected request loads the session and the account, so logout, role changes and deactivation apply to the next request.
- Logging out deletes that session. Deactivating a user deletes all of theirs, together with the audit record.
- Signing in always creates a new session and ends the one that browser had. Other browsers stay signed in.
- Tabs share the session. Signing in or out in one tab updates the others.
- A login locks the user row before creating its session, so it can't slip past a deactivation or password change.

In production the cookie is named `__Host-session` and is `Secure`, `HttpOnly` and `SameSite=Lax`, so it needs HTTPS and is sent
only to this host.

**Requests from other websites.** Browsers may attach cookies to requests that other sites start. The API therefore refuses any
change whose `Origin` header isn't exactly `FRONTEND_URL`, and any body that isn't JSON.

## Permissions

| Role | Granted by |
|---|---|
| `USER` | Registration |
| `ARTIST` | Registration |
| `ADMIN` | `npm run admin:create` only |

[`auth.ts`](../backend/src/middleware/auth.ts) checks the session, current role and account status on protected routes. Reserving
also checks them inside its transaction. The frontend hides pages by role, but only the API enforces access.

## Administrators

The first administrator is created from a terminal by someone with server access:

- The password is typed at a hidden prompt, never passed as an argument.
- It needs at least 14 characters and at most 72 bytes, bcrypt's limit. Predictable passwords are refused.
- The command refuses to run once any administrator exists, even a deactivated one.
- A database lock stops two simultaneous runs from both succeeding, and the account and audit record are saved together.

If the administrator is locked out, follow [administrator recovery](../DEPLOYMENT.md#administrator-recovery).

## Configuration checks

The server refuses to start with missing or unsafe settings. Error messages name the setting but never show its value. Production
also requires an exact HTTPS frontend address.

## Not implemented yet

- Delivering verification codes by email
- Password reset. The "Forgot password" page only explains that it is unavailable
- Limits on repeated login, sign-up and code attempts
- Stronger password rules for ordinary accounts, which need only 6 characters
- A second administrator, or a dedicated recovery command

The [roadmap](../README.md#roadmap) covers these.
