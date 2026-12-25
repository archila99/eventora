# Deployment

Eventora is **not deployed**, and must not be opened to the public yet. This page separates what works today from
what is only planned.

## Status

| Area | State |
|---|---|
| Startup validation of origin and database settings | Implemented and tested |
| Migrations with separate owner and application roles | Implemented; tested on PostgreSQL 14, not yet on 16 |
| First-administrator command | Implemented and tested |
| Email verification and sign-up limits | Implemented and tested, including real delivery through Resend from a development machine |
| Login attempt limits | Implemented and tested |
| Authorisation, moderation and account administration | Implemented and tested locally. See [Authorisation](docs/AUTHORIZATION.md) |
| Password reset and change | Implemented and tested, including real delivery through Resend |
| Dependency updates | `npm audit` reported no known vulnerabilities on 25 December 2026. New ones appear all the time, so check again before launch |
| Production Docker image and Compose file | **Not ready.** The current `Dockerfile` does not build |
| Orderly shutdown, readiness check and structured log | Implemented and tested, not in a container |
| Retention and erasure of personal data | **Not decided.** [Proposal for the owner](#before-launch-retention-and-erasure) |
| Rights to the event images | **Not confirmed.** [Required before launch](#before-launch-event-images) |
| Server, Nginx, TLS and DNS | Planned, not verified |
| Backups, restore tests and monitoring | **Not implemented** |

The `Dockerfile` builds each package alone, but both builds need the repository's `scripts/` and `shared/` folders.
It also does not set `VITE_API_URL`, which the frontend requires, and uses Node.js 20, which no longer gets security fixes. The
dependencies need Node.js 22.12 or later.

## Target design

**Planned only. None of this has been built.**

```mermaid
flowchart TD
    USER["Browser"] -->|"HTTPS"| NGINX["Nginx on the VPS"]
    subgraph DOCKER["Docker Compose"]
        APP["Eventora container: API and built frontend"] -->|"Private network"| PG[("PostgreSQL 16 container")]
        PG --> VOL["Persistent storage"]
    end
    NGINX -->|"127.0.0.1 only"| APP
```

- OVHcloud VPS running Ubuntu 24.04 LTS, with Docker and Docker Compose
- Nginx on the host, terminating TLS with a Let's Encrypt certificate
- Application container published only on `127.0.0.1`, serving both the API and the built frontend
- PostgreSQL 16 container on a private Docker network, with no published port and with persistent storage
- Cloudflare for DNS and DNSSEC
- Public address: `https://eventora.alibekkerimov.dev`
- A new, empty production database. No development or earlier data is migrated

## Configuration

The README lists [every setting](README.md#configuration). In production:

- `NODE_ENV=production` must be set explicitly. The server and the migration command then ignore
  `backend/.env`. Don't keep that file in production.
- `FRONTEND_URL=https://eventora.alibekkerimov.dev`, with no trailing slash. It is the only origin that may change anything.
- `HOST=0.0.0.0` inside the container, because the default `127.0.0.1` can't be reached from outside it. Publish the port only on the
  server's own `127.0.0.1`.
- Generate `OTP_HMAC_SECRET` on the server and use it nowhere else.
- `TRUSTED_PROXIES=1` behind Nginx, which must send `X-Forwarded-For` with `$proxy_add_x_forwarded_for`. If Cloudflare's proxy is ever turned on
  as well, use 2. A wrong value makes all visitors share one limit, or lets them avoid it.
- `EMAIL_PROVIDER=resend`, with `EMAIL_FROM` and a `RESEND_API_KEY` used only in production. The server refuses to start without them.
  Keep click tracking off in Resend, because it rewrites links. Check delivery with `node dist/cli/testEmail.js`.
- The server needs outgoing HTTPS to `api.resend.com` and `api.pwnedpasswords.com`.
- `DATABASE_URL` uses `eventora_app` with a password. `MIGRATION_DATABASE_URL` belongs only in the migration step, never in the running app's environment.
- `VITE_API_URL=https://eventora.alibekkerimov.dev` must be set when the frontend is **built**, because Vite embeds it.

Keep environment files outside the repository, owned by the deploying user, with mode 600.

### What the container and Nginx have to do

| Topic | Requirement |
|---|---|
| HTTPS | Required. The session cookie is `Secure`, so signing in over plain HTTP does not work. Redirect HTTP to HTTPS |
| Restarting | Probe `/api/health`. It says nothing about the database, so an outage there does not restart the application |
| Sending traffic | Probe `/api/health/db`, which also fails while shutting down |
| Stopping | Send `SIGTERM` directly to Node.js, not to a shell or npm, and allow at least 20 seconds. Docker's default is 10 |
| Request size | The API accepts 100 kB. Set `client_max_body_size` to the same |
| Request rate | The application limits sign-in, sign-up, resets, comments and new events, but not reading. Limit requests per address with `limit_req`, above all for `/api/events`, where a search costs the most |
| Access log | Leave out the query string (`$uri` instead of `$request_uri`), because an administrator's search can contain an email address. Reset links keep their token after `#`, which browsers don't send |
| Log storage | Rotate the output of the container, and keep it no longer than the policy below allows |
| Connections | The application opens up to 15 connections to PostgreSQL. Set `connection_limit` in `DATABASE_URL` to change that |

## First-time database setup

These steps were rehearsed on a disposable local server, not in Docker or on a VPS.

1. As the PostgreSQL administrator, create the database and roles, then set both role passwords at the hidden prompts:

   ```bash
   psql -X -d postgres -v ON_ERROR_STOP=1 -v dbname=eventora -v purpose='eventora production' -f backend/db/provision.sql
   psql -X -d postgres -c '\password eventora_migrator'
   psql -X -d postgres -c '\password eventora_app'
   ```

2. From `backend/`, with both database URLs set, apply migrations. Repeat this before starting each new release:

   ```bash
   node dist/cli/migrate.js
   ```

3. With the application's settings, create the first administrator from an interactive terminal:

   ```bash
   node dist/cli/createAdmin.js
   ```

4. Start the application with `node dist/index.js`, then sign in and create the real venues and time slots.
   Nothing is inserted automatically, and the demo seed refuses to run in production.

In production, the application refuses to start if its database role could change the schema.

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
| Server and access logs | Not kept yet | 30 days |
| Backups | None yet | 30 days. After restoring one, repeat the erasures since |

**When someone asks for erasure:** confirm by email that the account is theirs, deactivate it, cancel their upcoming events if they are an
artist, then do at once what would otherwise wait 30 days, and answer within one month. Until a command exists, a database operator has to do this.

The written policy has to answer:

- How long to keep withdrawn and hidden comments, deactivated accounts, bookings, audit records and backups, and why.
- What happens when someone asks for their data to be erased. For example, remove their comment text and replace their name and
  email address, but keep anonymous bookings and audit records.
- Who carries this out, how it is recorded, and how it also reaches restored backups.
- What the privacy notice says. "Withdrawn" must not be presented as "deleted".

The application's database role can't delete these records, so erasure needs a separate, audited command that runs with its own rights.

## Before launch: event images

The six bundled images show real, recognisable buildings, and the repository does not record where they come from. The owner has to confirm the
source and licence of each one, or replace it, and add any credit that the licence asks for.

Uploads stay off. To allow them later, Eventora needs persistent storage that is part of the backups, limits on type, size and number, new
encoding that removes hidden data such as locations, moderation, and the artist's confirmation that they may use the image.

## Administrator recovery

`createAdmin` refuses to run while any administrator exists, even a deactivated one, and has no override. A dedicated recovery
command is planned. Until then, someone with database access can retire the lost account and create a new one.

Back up the database first. Then run this as `eventora_migrator` in `psql`. It asks for the lost administrator's email address:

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
- Resend's free plan sends 100 emails a day. Automated sign-ups could use up the sign-up share, so before launch move to a paid plan or add
  a bot check. A bot check, such as Cloudflare Turnstile, needs the owner's approval: it sends visitors' data to another company.
- Each password check uses about 32 MB for a moment, at most three at once. Measure this on the server before launch.
- New image uploads are not accepted. Events use the bundled images.

## If a credential is ever committed

Removing a file does not remove it from Git history. Treat the credential as public: revoke it at the provider and never reuse it.
Production must use newly generated credentials that have never appeared in this repository.
