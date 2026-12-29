# Deployment

Eventora runs on its server as a **controlled portfolio demonstration: registration is closed to the public**. The server still has version `b3c6ffc`; the owner deploys later versions by hand. What this page says about the server and the
providers was reported by the owner on 27 December 2026 and not checked from this project. The page explains the setup and lists what the owner still has to confirm. The exact commands are in the [runbook](deploy/RUNBOOK.md).

## Status

| Area | State |
|---|---|
| Production image and Compose file | Implemented. Tested as arm64 on a Mac and as native amd64, which is what the server uses, on GitHub |
| PostgreSQL 16 | Every database test passes on 16.16 |
| Migrations with separate owner and application roles | Implemented and tested in the production containers |
| Nginx configuration | Tested with Nginx 1.24, the version of Ubuntu 24.04, and a test certificate. In use on the server |
| Backup, restore and health check | Implemented and rehearsed, with encrypted copies for another computer. The owner has transferred and decrypted a real encrypted copy, and restarted the server |
| Continuous integration | [Workflow](.github/workflows/ci.yml) in use. [Its first run](https://github.com/archila99/eventora/actions/runs/52129120894) passed all seven jobs |
| Real email | Works from the server, including a real registration with its code |
| Bot protection | [Implemented](#bot-protection) with Cloudflare Turnstile and tested with a stand-in. A real registration passed it. Its optional clearance cookie is off |
| Retention, erasure and privacy notice | [Implemented](#retention-and-erasure). [Some statements](#what-the-owner-has-to-confirm) need the owner |
| Server, DNS and certificate | In use |

## Design

```mermaid
flowchart TD
    USER["Browser"] -->|"HTTPS"| NGINX["Nginx on the server"]
    subgraph DOCKER["Docker Compose"]
        MIG["migrate: runs once per start"] --> PG
        MAIN["maintenance: every night, and to close accounts"] --> PG
        APP["app: API and built frontend"] -->|"Private network"| PG[("db: PostgreSQL 16")]
        PG --> VOL["Volume db-data"]
    end
    NGINX -->|"127.0.0.1:3001"| APP
    APP -->|"HTTPS"| OUT["Resend, Have I Been Pwned, Turnstile"]
```

| File | Purpose |
|---|---|
| [`Dockerfile`](Dockerfile) | One image for the application, the migrations and the operator commands. Runs as the user `node`, which can't change the code |
| [`compose.yaml`](compose.yaml) | The four services, their networks, limits, logs and health checks |
| [`deploy/create-env.sh`](deploy/create-env.sh) | Creates the settings and random secrets from the templates beside it |
| [`deploy/postgres-init.sh`](deploy/postgres-init.sh) | Creates the database and roles in an empty volume, with [`provision.sql`](backend/db/provision.sql) |
| [`deploy/nginx/`](deploy/nginx/eventora.conf) | The site, and an optional rule that closes sign-up |
| [`deploy/backup.sh`](deploy/backup.sh), [`restore-check.sh`](deploy/restore-check.sh), [`restore.sh`](deploy/restore.sh) | Save the database, prove that a backup works, and recover from one |
| [`deploy/fetch-backups.sh`](deploy/fetch-backups.sh) | Runs on the owner's computer and collects the encrypted copies |
| [`deploy/account.sh`](deploy/account.sh), [`retention.sh`](deploy/retention.sh), [`erasures.sh`](deploy/erasures.sh) | Close or erase an account, apply the retention periods, and keep the erasure record |
| [`deploy/check.sh`](deploy/check.sh) | One look at the containers, errors, disk, memory, backups and retention |
| [`deploy/test/acceptance.sh`](deploy/test/acceptance.sh) | Tests all of the above together. See [Testing](docs/TESTING.md#the-production-containers) |

**Starting in order.** `app` waits until PostgreSQL is healthy and `migrate` has succeeded. The application also checks by itself that every table it needs is
there, and refuses to start otherwise or if its role could change the schema.

**Who knows which password.** Each container gets only its own settings file. The running application never holds the password of the
administrator or of the schema owner. The two short-lived services `migrate` and `maintenance` do. Whoever controls Docker on the server can read all of them, so treat that right like root.

**Limits.** The application may use 768 MB and 1.5 processors, PostgreSQL 1 GB and 1.5 processors, out of 12 GB and 6. Each container keeps at most 50 MB of logs.

**Health.** `/api/health` only says that the process answers. `/api/health/db` also needs the database, and is what Docker shows. Docker never
restarts a container for being unhealthy, only when it ends.

## Configuration

The README lists [every setting](README.md#configuration). The templates are [`app.env`](deploy/app.env.example), [`db.env`](deploy/db.env.example) and
[`migrate.env`](deploy/migrate.env.example). Things that are easy to get wrong:

- `FRONTEND_URL` and the `VITE_API_URL` built into the image must be the same address. Both are `https://eventora.alibekkerimov.dev`.
- `TRUSTED_PROXIES=1` fits the Nginx configuration here, which replaces `X-Forwarded-For` with the visitor's real address. Nobody can invent one to get around
  the limits. If Cloudflare's proxy is ever turned on, both have to change together, or all visitors share one limit.
- `SIGNUP_EMAILS_PER_DAY` and `RESET_EMAILS_PER_DAY` together must stay below Resend's daily quota.
- `TURNSTILE_SITE_KEY` is public and is **not** built into the image. The running application gives it to the page through `/api/config`.
- `PRIVACY_CONTACT_EMAIL` is shown to everybody.
- The production server and the migration command ignore `backend/.env`.

## Bot protection

Two requests can make Eventora email a stranger: signing up and asking for a password reset. Both need a solved Cloudflare Turnstile challenge, which the server checks itself.

| Protection | Sign-up | Another code | Password reset |
|---|---|---|---|
| Turnstile, for this purpose and host name, once | Yes | No: only the browser that passed it can ask | Yes |
| Per network address (an IPv6 /64 counts as one) | 10 an hour | | 10 an hour |
| Per email address | 5 an hour, 10 a day | 3 codes per sign-up, a minute apart | 3 an hour, 6 a day |
| Everybody together, per day | 70 (`SIGNUP_EMAILS_PER_DAY`), including further codes | | 20 (`RESET_EMAILS_PER_DAY`) |

- **Order:** the input, the limit per address, Turnstile, the limits per email address, and only then hashing and sending.
- **If Cloudflare doesn't answer** within 5 seconds, nothing is sent and the visitor is asked to try later. Signing in and booking don't depend on it.
- **Nothing reveals an account.** Reaching the daily limit for resets is logged as `reset_email_limit_reached`, not shown.
- Turnstile makes automated abuse expensive, not impossible. The limits decide how much it can do. Sign-up can be closed with
  [one Nginx rule](deploy/nginx/eventora-signup-closed.conf).
- The server does not send visitors' addresses to Cloudflare. Their browsers connect to it themselves on those two pages.

## Retention and erasure

The owner approved these periods. They are a policy, **not a statement that Eventora meets any law**.

| Data | Period | Applied by |
|---|---|---|
| Unfinished sign-ups, reset links, limits, sessions | Until they are of no use | The application, every 10 minutes |
| Active and suspended accounts | While reasonably necessary. Reviewed after six months without use, never deleted automatically for it | A person, [by hand](deploy/RUNBOOK.md#reviewing-unused-and-suspended-accounts) |
| Accounts closed for good | 30 days, then erased. At once after a verified request | `retention.sh`, `account.sh` |
| Reservations and tickets | Kept, without name and address after an erasure | |
| Text of withdrawn and hidden comments | 90 days. The empty place stays for its replies | `retention.sh` |
| Audit records | 12 months | `retention.sh` |
| Container logs | 30 days | `retention.sh` |
| Nginx logs | 14 days | The server's `logrotate`: daily, 14 kept |
| Copies made for people who asked for their data | Until sent, at most a week | `retention.sh` |
| Backups, on the server and on the owner's computer | 30 days | `backup.sh`, `fetch-backups.sh` |
| OVHcloud's daily backup of the whole server | [Not verified](#required-before-registration-opens-to-the-public) | OVHcloud |
| Erasure record | 45 days | `erasures.sh` |

**Suspended or closed.** Deactivating an account on the Users page can always be undone, and nothing follows from it. Closing it for good is a separate decision with its own
date, made only with [`account.sh`](deploy/RUNBOOK.md#requests-about-personal-data).

**What an erasure does.** In one transaction it replaces name and email address, removes the password, sessions and links, releases reservations, cancels an artist's upcoming
events, empties hidden and withdrawn comments, and empties the details of audit records that could quote the person. The database refuses an account marked as erased that still has a name, address or password.

**Anonymous or not.** Inside the live database nothing connects the remaining number with a person, as far as Eventora can tell. Three things limit that:
backups still connect them for up to 30 days, and OVHcloud's own backup for a time that isn't known yet, so until then the data is only pseudonymous; a list of visited events can point to somebody who is known from elsewhere; and
visible comments, titles and descriptions stay until a person has read them, because no program can recognise every name. `account.sh` finds and removes such text.

**After a restore.** An older backup contains people who were erased since, and comments that their authors withdrew since. The erasure record lies outside the database and holds only numbers of accounts and texts, dates, and what was done. `restore.sh`
repeats it before the site opens, and keeps the site closed if that fails. A withdrawn comment keeps its old date, so its 90 days don't start again. What an administrator hid since the backup is not in the record and has to be hidden again. 45 days is the 30 days of the backups and two weeks to spare.

**Searches by administrators** can be a name or an email address. Nginx leaves the part after `?` out of its access log, but its error log contains whole addresses and can't be told otherwise. So these searches are never part of an
address: the pages keep them in the browser's history and send them in the header `X-Search`, and the API refuses them anywhere else. The error log keeps its full use for finding faults. What visitors type into the public search for events can
still appear there when a request fails.

**Rights.** The application still can't change or delete an audit record. Only the short-lived `maintenance` container can. It connects as the owner of the schema, has no way to the
internet, and ends after its work.

## What the owner has to confirm

Eventora runs as a restricted demonstration for people the owner knows. **It still processes personal data:** existing accounts, bookings, comments and audit records, and the network addresses of all visitors in the web server's logs. Closing registration
reduces that but doesn't end it, so the periods, rights and requests on this page apply now. Nothing here is a statement that Eventora complies with the UK GDPR or any other law.

### Required before registration opens to the public

Until every row is settled, keep the [Nginx rule](deploy/nginx/eventora-signup-closed.conf) that closes sign-up.

| Subject | Known | Still to be verified |
|---|---|---|
| OVHcloud contract | The owner read the published Data Processing Agreement (21 March 2022), list of subprocessors (16 October 2025) and VPS Specific Terms (10 April 2025) | Whether these versions apply to this contract, and which safeguards cover the transfer to Canada |
| OVHcloud's automatic backup | On, every day at 20:05 UTC. Separate from Eventora's own backups | How long and where it is kept, and whether it is encrypted. It copies the whole server, so it holds the unencrypted database and the secrets, and may outlive the 30 days of the other backups |
| Resend | Sends all emails. Stores them in the United States | Contract, safeguards and retention |
| Cloudflare | Turnstile. Its optional clearance cookie is off | Contract and safeguards, and [what it stores in the browser](#cookies-and-consent) |
| Google | On the owner's list of providers. Not part of this project's code or configuration | Its role, contract, safeguards and retention. The notice speaks only of "email providers" for messages to the contact address |
| ICO | | Whether the data protection fee applies |

The notice says openly that contracts, safeguards and OVHcloud's backup are still being confirmed. Correct those sentences as soon as they are.

### Decided

- **Unused accounts** are [reviewed by a person](deploy/RUNBOOK.md#reviewing-unused-and-suspended-accounts) after six months without use. The owner writes to the holder first, and closing keeps its 30 days. No program closes, deletes or emails anybody for being unused.
- **Accounts from before the terms** stay: the administrator and a few test accounts. They never confirmed their age or accepted the terms on the site. Each holder of a test account has to [confirm both](deploy/RUNBOOK.md#accounts-from-before-the-terms) before using it further.
- **The terms** name no governing law and exclude no liability.

### Lawful bases

These are the owner's proposed bases and the reasons for them, not legal advice. Review them when the purpose or the data changes.

| Purpose | Proposed basis | Why it is needed | Why it is proportionate |
|---|---|---|---|
| Account, sign-in, bookings, publishing, and emails about them | Contract: the [terms of use](frontend/src/pages/Terms.tsx) | An account needs an address to verify and to recover it, a password, and a name for what it publishes. A booking has to belong to an account | Four details are asked for. No date of birth, telephone number, postal address or payment details |
| Preventing abuse: attempt limits, Turnstile, the check for leaked passwords, moderation | Legitimate interests: protecting users, strangers' mailboxes and the service | Without them anybody could guess passwords, send emails to strangers or publish harmful text. A limit alone doesn't stop many addresses acting together | Limits store keyed hashes. Turnstile runs only on two forms. Five characters of a hash leave the server. Moderation can be undone and gives a reason |
| Audit records and technical logs | Legitimate interests: finding and explaining faults, misuse and disputed decisions | A decision or an attack can't be examined afterwards without a record | 12 months for audit records, 14 and 30 days for logs. Records hold no passwords or tokens. Administrators' searches stay out of the logs |
| Backups and the erasure record | Legitimate interests: recovering after a failure without undoing erasures | One server can fail, and a restore would otherwise bring erased people back | 30 and 45 days. Copies that leave the server are encrypted. The record holds no names or texts. OVHcloud's own backup is **not** assessed yet, see above |
| Bookings after an erasure | Legitimate interests: correct records of an event | The number of sold and refunded tickets has to stay right | Name and address are gone. Only the account number remains, treated as pseudonymous data |
| Answering requests about data | Legal obligation, where the law requires an answer | The person has to be recognised and the answer shown to be given | A code to the registered address, no identity documents. Exports are deleted after a week at the latest |

**Balance for legitimate interests.** Users of a site with accounts can expect it to be protected and backed up, and the notice says how. The data isn't sensitive by its purpose, isn't used for advertising or profiles, and is seen by the owner alone as administrator and operator. The
effect on people is small, and they can object. What people write themselves can be sensitive, so the notice asks them not to publish private things, and texts can be withdrawn, hidden and removed. The open points about providers belong to this balance and have
to be settled before it can cover the general public.

### Cookies and consent

There is no consent banner. Eventora itself stores two cookies, for signing in and signing up, the time of the last sign-in, and the theme if a visitor chooses one. The owner regards these as needed for what the visitor asks for.

**Not verified:** what Turnstile's own script and frame store or read in the browser on `/register` and `/forgot-password`, and whether that needs consent. Check it with the browser's developer tools and Cloudflare's documentation before registration opens to the public.
Closing sign-up does not remove Turnstile from those two pages, and resetting a password still uses it.

## Event images

Eventora ships six original illustrations. The photographs used before remain only in the Git history.

Artists can also upload a photo. It is stored in the database, so it is part of the backups, and it is hidden, erased or replaced together
with its event. The server draws every photo again, at most 1600 pixels wide or high, which removes hidden data such as the place where it was taken.
Each event has one photo, and an artist can have five that no event uses yet. An administrator moderates a photo by hiding its event. The form
asks artists to upload only what they may use. Nginx needs the block `location = /api/events/photos`; without it, larger photos are refused.

## Administrator recovery

`createAdmin` refuses to run while any administrator exists, even a deactivated one, and has no override. A dedicated recovery
command is planned. Until then, someone with database access can retire the lost account and create a new one.

Back up the database first. Then run this in `psql`, on the server with `sudo docker compose exec db psql -U postgres -d eventora`. It asks for the lost administrator's email address:

```sql
\set ON_ERROR_STOP on
\prompt 'Email of the administrator to retire: ' lost_email
BEGIN;
WITH retired AS (
  UPDATE "User" SET role = 'USER', "deletedAt" = now()
  WHERE email = lower(:'lost_email') AND role = 'ADMIN'
  RETURNING id
), revoked AS (
  DELETE FROM "Session" WHERE "userId" IN (SELECT id FROM retired)
)
INSERT INTO "AuditLog" (id, action, "entityType", "entityId", details)
SELECT gen_random_uuid()::text, 'ADMIN_RETIRED', 'User', id, '{"source":"database-operator"}' FROM retired;
COMMIT;
```

The result must be `INSERT 0 1`. `INSERT 0 0` means no administrator had that address and nothing changed. Then run `createAdmin`
with a **different** email address. The old account is signed out everywhere immediately.

## Behaviour to know about

- The session cookie works only over HTTPS and only on the exact host that set it, so the frontend and API must share one address.
- Purchases and refunds are simulated. Don't sell real tickets with this version.
- Event times are UK local time, whatever the server's time zone.
- Expired reservations are released by a timer inside the application process, and by the next reservation for the same event. No separate scheduler is needed.
- Resend's free plan sends 100 emails a day. See [bot protection](#bot-protection).
- Each password check uses about 32 MB for a moment, at most three at once. Measure this on the server before launch.
- Uploaded photos make the database and each backup larger, by a few hundred kilobytes per event.

## If a credential is ever committed

Removing a file does not remove it from Git history. Treat the credential as public: revoke it at the provider and never reuse it.
Production must use newly generated credentials that have never appeared in this repository.
