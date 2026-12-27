# Authentication

## Registration

1. The visitor submits a name, email, password and role, and the token of a solved [bot check](#bot-check). Only `USER` and `ARTIST` are accepted.
   They also have to confirm that they are 18 or over and accept the [terms of use](../frontend/src/pages/Terms.tsx). The API refuses the request without both, before it counts an attempt.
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

- **The age is only what the visitor says.** No date of birth is asked for, and nothing about the two confirmations is stored: since they were introduced, no account can come into being without them, so its creation date says which version of the terms applied. Administrators and older accounts never confirmed anything there, so holders of older test accounts are [asked by hand](../deploy/RUNBOOK.md#accounts-from-before-the-terms).
- **Sign-ups are separate.** Someone else registering your address can't change your password or role, and their code doesn't work
  in your browser.
- **Attempts are counted before the code is compared**, in their own committed statement, so parallel guesses can't get extra tries.
- **The page never says whether an address is registered.** An existing user gets an email saying that they already have an account.
- **Email can't be part of a database transaction.** The sign-up is saved first, then the email is sent. If sending fails, the page
  says so and offers another try.
- Unused sign-ups are deleted after an hour, with their password hashes. Limits are stored under keyed hashes, not addresses.

## Bot check

Signing up and asking for a password reset need a solved [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) challenge, because both send an email.
[`botCheck.ts`](../backend/src/lib/botCheck.ts) asks Cloudflare about each token before anything is sent:

- The token must be valid, unused, made on this website and for this form. A token for signing up can't be used for a password reset.
- It is checked after the limit per client and before the limits per email address, so a robot can't use up somebody else's.
- If Cloudflare doesn't answer in 5 seconds, or refuses our key, nothing is sent and the reply is 503.
- Logs name the kind of failure, never the token or key.
- **Production refuses to start** without both keys, or with one of Cloudflare's published test keys. Development without keys has no check.

Asking for another code needs no new challenge: the sign-up cookie exists only in a browser that passed one, and allows three codes. See all limits in [Deployment](../DEPLOYMENT.md#bot-protection).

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
- The account page lists the user's sessions by browser and system, such as "Chrome on Mac", and can end one or all of them. The full
  browser header and the IP address are not stored.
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

## Passwords

- **Rules:** 8 to 128 characters in any alphabet, with at least one number and one special character. A space is not a special character.
- **Predictable passwords** are refused even if they follow those rules, such as `Password1!` or the email name with `1!` added.
- **Leaked passwords** are refused using [Have I Been Pwned](https://haveibeenpwned.com/Passwords). Only the first five characters of
  the password's SHA-1 hash are sent. If the service doesn't answer, the other rules still apply.
- **Storage:** scrypt with a random salt (N=2^15, r=8, p=3, as OWASP recommends). It runs outside the main thread, at most three at a time.
  Older bcrypt hashes still work and are replaced at the next login.

**Forgotten password.** The user gets a link with 32 random bytes, valid for 30 minutes and one use. Only a hash is stored. The token
comes after `#` in the link, so browsers never send it to a server while loading the page. The reply is the same for every address, and is
sent before the email so that its timing reveals nothing. Limits: 3 links an hour and 6 a day per address, 10 an hour per client, and
`RESET_EMAILS_PER_DAY` for everybody. Reaching the last one is logged but not shown.

**Changing a password** requires the current one, with 5 attempts in 15 minutes.

Both end every session, cancel unused links, write an audit record and email a notice to the owner. After a change, only the browser that made it
stays signed in. After a reset, the user logs in normally.

Administrators can change their password but can't reset it by email, because access to their mailbox would then be enough to control
Eventora.

## Roles

| Role | Granted by |
|---|---|
| `USER` | Registration |
| `ARTIST` | Registration |
| `ADMIN` | `npm run admin:create` only |

[`auth.ts`](../backend/src/middleware/auth.ts) checks the session, current role and account status on protected routes, and every change checks
them again inside its transaction. [AUTHORIZATION.md](AUTHORIZATION.md) lists what each role may do.

## Administrators

The first administrator is created from a terminal by someone with server access:

- The password is typed at a hidden prompt, never passed as an argument.
- It follows the same rules as every other password.
- The command refuses to run once any administrator exists, even a deactivated one.
- A database lock stops two simultaneous runs from both succeeding, and the account and audit record are saved together.

If the administrator is locked out, follow [administrator recovery](../DEPLOYMENT.md#administrator-recovery).

## Configuration checks

The server refuses to start with missing or unsafe settings. Error messages name the setting but never show its value. Production
also requires an exact HTTPS frontend address.

## Not implemented yet

- A second administrator, or a dedicated recovery command

The [roadmap](../README.md#roadmap) covers these.
