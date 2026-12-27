# Deployment

Eventora's version `b3c6ffc` runs on its server, with **registration closed** until the changes for age, terms and privacy are deployed. What this page says about the server was reported by the owner on
27 December 2026 and not checked from this project. The page explains the setup and lists what the owner still has to confirm. The exact commands are in the [runbook](deploy/RUNBOOK.md).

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
| Active and suspended accounts | While reasonably necessary. Nothing is deleted for being unused | A person, [regularly](deploy/RUNBOOK.md#reviewing-unused-and-suspended-accounts) |
| Accounts closed for good | 30 days, then erased. At once after a verified request | `retention.sh`, `account.sh` |
| Reservations and tickets | Kept, without name and address after an erasure | |
| Text of withdrawn and hidden comments | 90 days. The empty place stays for its replies | `retention.sh` |
| Audit records | 12 months | `retention.sh` |
| Container logs | 30 days | `retention.sh` |
| Nginx logs | 14 days | The server's `logrotate`: daily, 14 kept |
| Copies made for people who asked for their data | Until sent, at most a week | `retention.sh` |
| Backups, on the server and on the owner's computer | 30 days | `backup.sh`, `fetch-backups.sh` |
| Erasure record | 45 days | `erasures.sh` |

**Suspended or closed.** Deactivating an account on the Users page can always be undone, and nothing follows from it. Closing it for good is a separate decision with its own
date, made only with [`account.sh`](deploy/RUNBOOK.md#requests-about-personal-data).

**What an erasure does.** In one transaction it replaces name and email address, removes the password, sessions and links, releases reservations, cancels an artist's upcoming
events, empties hidden and withdrawn comments, and empties the details of audit records that could quote the person. The database refuses an account marked as erased that still has a name, address or password.

**Anonymous or not.** Inside the live database nothing connects the remaining number with a person, as far as Eventora can tell. Three things limit that:
backups still connect them for up to 30 days, so until then the data is only pseudonymous; a list of visited events can point to somebody who is known from elsewhere; and
visible comments, titles and descriptions stay until a person has read them, because no program can recognise every name. `account.sh` finds and removes such text.

**After a restore.** An older backup contains people who were erased since, and comments that their authors withdrew since. The erasure record lies outside the database and holds only numbers of accounts and texts, dates, and what was done. `restore.sh`
repeats it before the site opens, and keeps the site closed if that fails. A withdrawn comment keeps its old date, so its 90 days don't start again. What an administrator hid since the backup is not in the record and has to be hidden again. 45 days is the 30 days of the backups and two weeks to spare.

**Searches by administrators** can be a name or an email address. Nginx leaves the part after `?` out of its access log, but its error log contains whole addresses and can't be told otherwise. So these searches are never part of an
address: the pages keep them in the browser's history and send them in the header `X-Search`, and the API refuses them anywhere else. The error log keeps its full use for finding faults. What visitors type into the public search for events can
still appear there when a request fails.

**Rights.** The application still can't change or delete an audit record. Only the short-lived `maintenance` container can. It connects as the owner of the schema, has no way to the
internet, and ends after its work.

## What the owner has to confirm

The [privacy notice](frontend/src/pages/Privacy.tsx) and the [terms of use](frontend/src/pages/Terms.tsx) follow the owner's decisions of 27 December 2026: the controller, the contact address, the age of 18, the location of the server and the legal
bases. These points are still open, and the project can't decide them:

- **Transfers and agreements.** Which safeguards and contracts apply with OVHcloud, Resend and Cloudflare for Canada, the United States and elsewhere. The notice says that this is being confirmed. Replace that sentence once it is.
- **The legal bases.** Contract, legitimate interests and legal obligation are proposals. For legitimate interests, write down why they outweigh the interests of the users.
- **Accounts from before the terms.** They never confirmed their age or accepted the terms. Decide whether to ask their owners or to close them.
- **Unused accounts.** Whether 24 months without use should end in closing. Until then a person reviews them, and nothing happens automatically.
- **Law and liability.** The terms name no governing law and exclude no liability.
- **The ICO's data protection fee,** and whether it applies.
- **OVHcloud's own backups:** whether they are on, and how long they are kept. The notice doesn't mention them.

## Event images

Eventora ships six original illustrations. The photographs used before remain only in the Git history.

Uploads stay off. To allow them later, Eventora needs persistent storage that is part of the backups, limits on type, size and number, new
encoding that removes hidden data such as locations, moderation, and the artist's confirmation that they may use the image.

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
- New image uploads are not accepted. Events use the bundled images.

## If a credential is ever committed

Removing a file does not remove it from Git history. Treat the credential as public: revoke it at the provider and never reuse it.
Production must use newly generated credentials that have never appeared in this repository.
