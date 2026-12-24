# Authentication and access

## Registration

1. The visitor submits a name, email, password and role. Only `USER` and `ARTIST` are accepted.
2. The API stores a **sign-up**: the details, a password hash and a keyed hash of a random 6-digit code. No account exists yet.
3. The code is emailed. The browser gets a separate random secret in an `HttpOnly` cookie.
4. The right code, from that browser, creates the account, signs the user in and deletes the sign-up, all in one transaction.

| Limit | Value |
|---|---|
| Code lifetime | 10 minutes |
| Attempts per code | 5 |
| Codes per sign-up | 3, at least a minute apart. A new code replaces the old one |
| Sign-ups per address | 5 an hour and 10 a day |
| Sign-ups per client | 10 an hour. An IPv6 /64 network counts as one client |
| Sign-up emails in total | `SIGNUP_EMAILS_PER_DAY`, so that password resets always have some quota left |

- **Sign-ups are separate.** Someone else registering your address can't change your password or role, and their code doesn't work
  in your browser.
- **Attempts are counted before the code is compared**, in their own committed statement, so parallel guesses can't get extra tries.
- **The page never says whether an address is registered.** An existing user gets an email saying that they already have an account.
- **Email can't be part of a database transaction.** The sign-up is saved first, then the email is sent. If sending fails, the page
  says so and offers another try.
- Unused sign-ups are deleted after an hour, with their password hashes. Limits are stored under keyed hashes, not addresses.

## Email

[`backend/src/email`](../backend/src/email) sends through [Resend](https://resend.com) with a 5-second timeout and one retry. An
idempotency key stops a retry from sending twice. Logs show the template, result and provider ID, never the address or code.
Development saves emails in `backend/.mail` instead, and tests keep them in memory. Production refuses to start without Resend.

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

## Login limits

| Failed logins | Limit |
|---|---|
| One account from one client | 5 in 15 minutes |
| One account from anywhere | 100 an hour |
| One client, any account | 100 in 15 minutes |

- Each attempt is counted before the password is checked, and given back if the login succeeds. Parallel guesses can't avoid this.
- Limits end by themselves. Nothing locks an account permanently, because anyone could then lock out a real user.
- Unknown, deactivated and wrong-password logins get the same reply and take about as long.
- The audit log records sign-ups, logins, failed and blocked logins, and logouts by user. For unknown accounts nothing is recorded, because
  people sometimes type a password into the email field.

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

- Password reset. The "Forgot password" page only explains that it is unavailable
- Stronger password rules for ordinary accounts, which need only 6 characters
- A second administrator, or a dedicated recovery command

The [roadmap](../README.md#roadmap) covers these.
