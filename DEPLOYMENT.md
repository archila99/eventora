# Deployment

Eventora is **not deployed**, and must not be opened to the public yet. This page separates what works today from
what is only planned.

## Status

| Area | State |
|---|---|
| Startup validation of secrets, origin and database settings | Implemented and tested |
| Migrations with separate owner and application roles | Implemented; tested on PostgreSQL 14, not yet on 16 |
| First-administrator command | Implemented and tested |
| Email verification | **Not implemented.** Codes are returned to the browser. Blocks public launch |
| Login and code attempt limits | **Not implemented.** Blocks public launch |
| Production Docker image and Compose file | **Not ready.** The current `Dockerfile` does not build |
| Server, Nginx, TLS and DNS | Planned, not verified |
| Backups, restore tests and monitoring | **Not implemented** |

The `Dockerfile` builds each package alone, but both builds need the repository's `scripts/` and `shared/` folders.
It also does not set `VITE_API_URL`, which the frontend requires.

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

- `NODE_ENV=production` must be set explicitly. The server then ignores `backend/.env`, but the migration command can still pick up
  missing settings from it, because Prisma loads that file itself. Don't keep a `backend/.env` in production.
- `FRONTEND_URL=https://eventora.alibekkerimov.dev`, with no trailing slash.
- Generate both JWT secrets on the server and use them nowhere else.
- `DATABASE_URL` uses `eventora_app` with a password. `MIGRATION_DATABASE_URL` belongs only in the migration step, never in the running app's environment.
- `VITE_API_URL=https://eventora.alibekkerimov.dev` must be set when the frontend is **built**, because Vite embeds it.

Keep environment files outside the repository, owned by the deploying user, with mode 600.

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
  UPDATE "RefreshToken" SET "revokedAt" = now()
  WHERE "userId" IN (SELECT id FROM retired) AND "revokedAt" IS NULL
)
INSERT INTO "AuditLog" (id, action, "entityType", "entityId", details)
SELECT gen_random_uuid()::text, 'ADMIN_RETIRED', 'User', id, '{"source":"database-operator"}' FROM retired;
COMMIT;
```

The result must be `INSERT 0 1`. `INSERT 0 0` means no administrator had that address and nothing changed. Then run `createAdmin`
with a **different** email address. Access tokens already issued to the old account keep working until they expire (15 minutes by
default); if it may be compromised, also replace `JWT_ACCESS_SECRET` and restart, which signs everyone's access token out at once.

## Behaviour to know about

- Refresh tokens are stored in an `HttpOnly`, `Secure`, `SameSite=None` cookie in production, so HTTPS is required.
- Expired reservations are released by a timer inside the application process. No separate scheduler is needed.
- New image uploads are not accepted. Events use the bundled images.

## If a credential is ever committed

Removing a file does not remove it from Git history. Treat the credential as public: revoke it at the provider and never reuse it.
Production must use newly generated credentials that have never appeared in this repository.
