# Deployment

Eventora is **not deployed yet**. Its production setup is ready and rehearsed on a development machine. This page explains it and lists what is
still undecided. The exact commands are in the [runbook](deploy/RUNBOOK.md).

## Status

| Area | State |
|---|---|
| Production image and Compose file | Implemented. Tested as arm64 and, emulated, as amd64, which is what the server uses |
| PostgreSQL 16 | Every database test passes on 16.16 |
| Migrations with separate owner and application roles | Implemented and tested in the production containers |
| Nginx configuration | Tested with Nginx 1.24, the version of Ubuntu 24.04, and a test certificate. Not yet on the server |
| Backup, restore and health check | Implemented and rehearsed. The timers are not installed anywhere yet |
| Continuous integration | [Workflow](.github/workflows/ci.yml) written and checked for mistakes. It runs for the first time when it is pushed |
| Real email | Worked from a development machine. To be repeated from the server |
| Bot protection for sign-up | **Not decided.** [Assessment](#before-launch-automated-sign-ups) |
| Retention and erasure of personal data, privacy notice | **Not decided.** [Proposal](#before-launch-retention-and-erasure) |
| Server, DNS and certificate | Prepared by the owner, not checked from this project |

## Design

```mermaid
flowchart TD
    USER["Browser"] -->|"HTTPS"| NGINX["Nginx on the server"]
    subgraph DOCKER["Docker Compose"]
        MIG["migrate: runs once per start"] --> PG
        APP["app: API and built frontend"] -->|"Private network"| PG[("db: PostgreSQL 16")]
        PG --> VOL["Volume db-data"]
    end
    NGINX -->|"127.0.0.1:3001"| APP
    APP -->|"HTTPS"| OUT["Resend, Have I Been Pwned"]
```

| File | Purpose |
|---|---|
| [`Dockerfile`](Dockerfile) | One image for the application, the migrations and the operator commands. Runs as the user `node`, which can't change the code |
| [`compose.yaml`](compose.yaml) | The three services, their networks, limits, logs and health checks |
| [`deploy/create-env.sh`](deploy/create-env.sh) | Creates the settings and random secrets from the templates beside it |
| [`deploy/postgres-init.sh`](deploy/postgres-init.sh) | Creates the database and roles in an empty volume, with [`provision.sql`](backend/db/provision.sql) |
| [`deploy/nginx/`](deploy/nginx/eventora.conf) | The site, and an optional rule that closes sign-up |
| [`deploy/backup.sh`](deploy/backup.sh), [`restore-check.sh`](deploy/restore-check.sh), [`restore.sh`](deploy/restore.sh) | Save the database, prove that a backup works, and recover from one |
| [`deploy/check.sh`](deploy/check.sh) | One look at the containers, errors, disk, memory and backups |
| [`deploy/test/acceptance.sh`](deploy/test/acceptance.sh) | Tests all of the above together. See [Testing](docs/TESTING.md#the-production-containers) |

**Starting in order.** `app` waits until PostgreSQL is healthy and `migrate` has succeeded. The application also checks by itself that every table it needs is
there, and refuses to start otherwise or if its role could change the schema.

**Who knows which password.** Each container gets only its own settings file. The running application never holds the password of the
administrator or of the schema owner. Whoever controls Docker on the server can read all of them, so treat that right like root.

**Limits.** The application may use 768 MB and 1.5 processors, PostgreSQL 1 GB and 1.5 processors, out of 12 GB and 6. Each container keeps at most 50 MB of logs.

**Health.** `/api/health` only says that the process answers. `/api/health/db` also needs the database, and is what Docker shows. Docker never
restarts a container for being unhealthy, only when it ends.

## Configuration

The README lists [every setting](README.md#configuration). The templates are [`app.env`](deploy/app.env.example), [`db.env`](deploy/db.env.example) and
[`migrate.env`](deploy/migrate.env.example). Things that are easy to get wrong:

- `FRONTEND_URL` and the `VITE_API_URL` built into the image must be the same address. Both are `https://eventora.alibekkerimov.dev`.
- `TRUSTED_PROXIES=1` fits the Nginx configuration here, which replaces `X-Forwarded-For` with the visitor's real address. Nobody can invent one to get around
  the limits. If Cloudflare's proxy is ever turned on, both have to change together, or all visitors share one limit.
- `SIGNUP_EMAILS_PER_DAY` must stay below Resend's daily quota.
- The production server and the migration command ignore `backend/.env`.

## Before launch: automated sign-ups

What limits sign-ups today:

| Limit | Value |
|---|---|
| Per network address | 10 an hour. For IPv6, a whole /64 network counts as one |
| Per email address | 5 an hour and 10 a day |
| All sign-up emails together | 70 a day (`SIGNUP_EMAILS_PER_DAY`), then sign-up closes until midnight UTC |
| All API requests per address, in Nginx | 20 a second |

They protect the database, passwords and email quota for password resets. They don't stop a program that uses many addresses: **seven are enough
to use up the 70 emails**, which closes sign-up for everyone and sends unwanted codes to strangers, which can harm the domain's reputation.

**Smallest safe addition: Cloudflare Turnstile on the sign-up form.** It works without Cloudflare's proxy. It needs:

1. The Turnstile box on the sign-up page, and its token in `POST /api/auth/register`.
2. A check of that token by the server at `https://challenges.cloudflare.com/turnstile/v0/siteverify`, before anything is hashed or sent. It also compares the
   host name and action, and refuses the sign-up if Cloudflare doesn't answer. A box without this check protects nothing.
3. `https://challenges.cloudflare.com` in `script-src` and `frame-src` of the content security policy.
4. Two settings: the site key when the image is built, and the secret key in `app.env`, required in production.
5. Tests with Cloudflare's published test keys, and a mention in the privacy notice, because visitors' data goes to Cloudflare.

**What the owner creates in Cloudflare** (Turnstile → Add widget): name `Eventora sign-up`, hostname `eventora.alibekkerimov.dev` only, mode **Managed**,
pre-clearance off. This gives a **site key**, which is public, and a **secret key**, which belongs only in `/etc/eventora/app.env`. No API token and no DNS change
is needed.

Until that is decided, sign-up can stay closed with [one Nginx rule](deploy/nginx/eventora-signup-closed.conf) while the rest of the site is public.

## Before launch: retention and erasure

**Not decided or implemented yet.** Eventora hides, withdraws and deactivates, but never deletes business records. The table is a proposal for
the owner to review, with legal advice for UK data protection law. The periods are suggestions, not legal requirements.

| Data | Today | Proposal |
|---|---|---|
| Unfinished sign-ups, reset links, limits, sessions | Deleted automatically once they are of no use | Keep it so |
| Active accounts | Kept | Keep while in use |
| Deactivated accounts | Kept | After 30 days, in which it can be undone, replace name, email address and password hash |
| Reservations and tickets | Kept | Keep without personal data once the account is anonymous |
| Withdrawn and hidden comments | Text kept, not shown | Remove the text after 90 days, which leaves time for disputes. Keep the empty place for its replies |
| Audit records | Kept, linked to accounts | 12 months. The link leads to an anonymous account after an erasure |
| Server and access logs | Containers keep the last 50 MB each, whatever the age. Nginx follows the server's log rotation, 14 days by default on Ubuntu | 30 days |
| Backups | `backup.sh` deletes them after 30 days, once it is in use | 30 days. After restoring one, repeat the erasures since |

**When someone asks for erasure:** confirm by email that the account is theirs, deactivate it, cancel their upcoming events if they are an
artist, then do at once what would otherwise wait 30 days, and answer within one month. Until a command exists, a database operator has to do this.

The written policy has to answer:

- How long to keep withdrawn and hidden comments, deactivated accounts, bookings, audit records and backups, and why.
- What happens when someone asks for their data to be erased. For example, remove their comment text and replace their name and
  email address, but keep anonymous bookings and audit records.
- Who carries this out, how it is recorded, and how it also reaches restored backups.
- What the privacy notice says. "Withdrawn" must not be presented as "deleted".

The application's database role can't delete these records, so erasure needs a separate, audited command that runs with its own rights.

**Still to be built once this is decided:** that erasure command, a scheduled job for the 30-day, 90-day and 12-month periods, deletion of container logs by age, a list
of erasures to repeat after a restore, and a privacy notice on the site, which has none today.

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
- Resend's free plan sends 100 emails a day. See [automated sign-ups](#before-launch-automated-sign-ups).
- Each password check uses about 32 MB for a moment, at most three at once. Measure this on the server before launch.
- New image uploads are not accepted. Events use the bundled images.

## If a credential is ever committed

Removing a file does not remove it from Git history. Treat the credential as public: revoke it at the provider and never reuse it.
Production must use newly generated credentials that have never appeared in this repository.
