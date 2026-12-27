# Testing

Tests use Node's built-in test runner. Database tests run against real PostgreSQL, not mocks. Run every command from the
repository root.

## Without a database

```bash
npm run typecheck
npm test
VITE_API_URL=http://localhost:3001 npm run build
```

`npm run typecheck` covers the backend and its tests; the frontend is type-checked as part of the build. `npm test` covers
configuration rules, permission policies, UK clock changes, validation messages and length limits, refused requests, page positions, the log, database time limits, ticket counts, security headers, password rules, the administrator prompt, seed safeguards, and a check that no secrets are tracked in Git.

## With a database

Create a disposable database as a PostgreSQL superuser. The tests need one because they create temporary roles.

```bash
createdb eventora_test_local
psql -d postgres -c "COMMENT ON DATABASE eventora_test_local IS 'eventora isolated integration tests'"
export TEST_DATABASE_URL=postgresql://YOUR_SUPERUSER@localhost:5432/eventora_test_local
npm run test:integration
```

The runner applies the migrations first. It refuses any database without that name pattern and comment, and the database your
`backend/.env` points to. If a run is interrupted, use a new database. No other setting in that file reaches the
tests, so they never hold a real email key.

Run one suite by name:

| Command | Tests | Covers |
|---|---|---|
| `npm run test:concurrency` | 19 | Last-ticket races, repeated purchases and reservations, purchase against expiry, overdue reservations, the expiry job after an interruption, capacity changes, rollback, deadlock retry |
| `npm run test:integration -- auth` | 19 | Password guessing, limits behind a proxy, session limits, logout, deactivation, overlapping logins, requests from other sites |
| `npm run test:integration -- permissions` | 5 | Every endpoint for seven kinds of people, refused requests that must change nothing, withdrawn text, forged fields. Fails if an endpoint is missing |
| `npm run test:integration -- authorization` | 8 | Changes that overlap a deactivation, venue closure, where simultaneous posts wait, rollback when the audit record fails, repeated requests |
| `npm run test:integration -- lifecycle` | 8 | Cancelling, simulated refunds, editing, the exact start time, cancelling against booking in both orders |
| `npm run test:integration -- moderation` | 9 | Hiding and restoring events and comments, withdrawal, leaks of hidden text, overlapping decisions |
| `npm run test:integration -- accounts` | 9 | Deactivation, released reservations, reactivation, overlapping changes, many at once |
| `npm run test:integration -- integrity` | 12 | Impossible dates, wrong input and its messages, booking through both clock changes, double bookings, venue changes, limits under parallel requests |
| `npm run test:integration -- upgrade` | 1 | A filled Phase 2 database: refused upgrade, recovery, comparison of every old value, then the real server with its restricted role |
| `npm run test:integration -- signup` | 15 | Codes, takeover attempts, parallel guesses, limits, failed emails, cleanup |
| `npm run test:integration -- password` | 11 | Reset links, changing a password, leaked passwords, hash upgrades |
| `npm run test:integration -- admin` | 8 | First administrator, concurrent runs, rollback, no administrator through registration |
| `npm run test:integration -- database` | 10 | Migrations, constraints, indexes, role permissions, and that the Prisma schema matches the migrations |
| `npm run test:integration -- resilience` | 4 | The real server while its database is cut off or frozen, shutdown during a booking, time limits, readiness, and no secrets in the log |
| `npm run test:integration -- search` | 5 | Words in every field, filters, cursors of other searches, events that must not appear, searches by administrators |
| `npm run test:integration -- slots` | 3 | Free times compared with what publishing accepts, UK clock change, refusals for each field |
| `npm run test:integration -- paging` | 9 | Every record exactly once, equal times, wrong cursors and sizes, past and upcoming events, hidden events, records added while reading, replies on other pages than their parents |
| `npm run test:integration -- scale` | 3 | 3,000 events: number of queries and use of indexes. Booking while others browse |

Overlapping requests are arranged without delays: the first is stopped just before it commits, and continues once PostgreSQL reports that
the second is waiting for it. Deadlines use a clock that the tests control.

Set `CONCURRENCY_ITERATIONS=100` to repeat the last-ticket race more often.

## In a browser

With `TEST_DATABASE_URL` set as above and Google Chrome installed:

```bash
npm run test:browser
```

This builds the frontend, serves it with the API on port 3997, and runs 43 [Playwright](https://playwright.dev) tests, each at desktop
size and at a phone width of 320 pixels. They cover where every address leads each kind of person, back and forward, browsing, searching, long lists, reserving and buying, lost replies, creating events with the keyboard and with values that are refused, editing and cancelling events, refund history, moderation of events and comments,
account deactivation and reactivation, sign-up, password reset and change, several tabs, logout, the session list, role-based navigation, the mobile menu, focus, dialogs, expired reservations, sold-out events and missing images.
Every page is checked for sideways scrolling at 320, 375, 390, 768, 1024 and 1440 pixels, and with the accessibility rules of axe. Any script error, or anything blocked by the content security policy, fails the test. Emails stay in memory.

To repeat them in Firefox and WebKit, the engine of Safari:

```bash
npx playwright install firefox webkit
OTHER_BROWSERS=1 npm run test:browser -- --project=firefox --project=webkit --project="webkit phone"
```

Phones are simulated by size and touch. No physical phone has been tested.

All tests share one network address, so repeating them more than twice in one run reaches the limit on sign-ups.

## The production containers

With Docker, Google Chrome, Python 3 and `npm ci` done:

```bash
deploy/test/acceptance.sh                # this computer's architecture
deploy/test/acceptance.sh linux/amd64    # the server's, emulated if necessary
```

It builds the production image and starts `compose.yaml` with the real Nginx configuration, new secrets and an empty database. Then it checks the
migrations, the rights of each database role, creating the administrator in a terminal, the journey from venue to ticket in a browser, invented visitor
addresses, a backup and its restore, a damaged backup, orderly shutdown, automatic restart, data that outlives its containers, recovery and the health check.
The image is not changed for this: a stand-in answers under the names of Resend and Have I Been Pwned, so no email leaves the computer.

## Continuous integration

[`ci.yml`](../.github/workflows/ci.yml) runs the type checks, unit tests, builds, every database suite on PostgreSQL 16, the browser tests in Chrome and the
acceptance test for each pull request and each push to `main`. It has no production secrets and deploys nothing.

## Latest full run

Commit `b9e15a1`, 27 December 2026, on an Apple Silicon Mac with Node.js 22.21.0 and PostgreSQL 16.16 in Docker. This is the last commit that changed
code; the commits that follow it only update documentation or merge.

- 70 of 70 tests without a database passed.
- 158 of 158 database tests passed.
- 86 of 86 browser tests passed in Chrome.
- Type checks and both production builds passed.
- The acceptance test of the production containers passed on arm64, and on amd64 through emulation. No real amd64 machine has been used yet.
- `npm audit` found no known vulnerabilities in the root project, the backend or the frontend. That says nothing about mistakes
  in our own code.

Firefox and WebKit were not repeated. All 129 of their tests passed on commit `b14cf2b` on 25 December 2026, and the frontend has not changed since. The database
tests passed on PostgreSQL 14.24 that day too.

**Emails** are captured by a simulated provider in all automated tests. Real delivery through Resend was checked by hand on
25 December 2026: sign-up code, reset link and password-change notice.

**Not measured:** code coverage. The continuous integration workflow has not run on GitHub yet.

## Load testing

[k6 scripts](../k6/README.md) put load on a local server. They check response times and errors, not booking correctness.
The results of a larger comparison are in [Performance](PERFORMANCE.md).
