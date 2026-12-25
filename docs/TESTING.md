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
configuration rules, refused requests, security headers, password rules, the administrator prompt, seed safeguards, and a check that no secrets are tracked in Git.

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
| `npm run test:concurrency` | 13 | Last-ticket races, purchase against expiry, capacity changes, rollback, deadlock retry |
| `npm run test:integration -- auth` | 19 | Password guessing, limits behind a proxy, session limits, logout, deactivation, overlapping logins, requests from other sites |
| `npm run test:integration -- signup` | 15 | Codes, takeover attempts, parallel guesses, limits, failed emails, cleanup |
| `npm run test:integration -- password` | 11 | Reset links, changing a password, leaked passwords, hash upgrades |
| `npm run test:integration -- admin` | 8 | First administrator, concurrent runs, rollback, no administrator through registration |
| `npm run test:integration -- database` | 8 | Migrations, constraints, indexes and role permissions |

Set `CONCURRENCY_ITERATIONS=100` to repeat the last-ticket race more often.

## In a browser

With `TEST_DATABASE_URL` set as above and Google Chrome installed:

```bash
npm run test:browser
```

This builds the frontend, serves it with the API on port 3997, and runs eleven [Playwright](https://playwright.dev) tests, each at desktop
size and at a phone width of 320 pixels. They cover browsing, reserving and buying, the artist and administrator pages, sign-up,
password reset and change, several tabs, logout, and the session list. Any script error, or anything blocked by the content security policy, fails the test. Emails stay in memory.

All tests share one network address, so repeating them more than twice in one run reaches the limit on sign-ups.

## Latest full run

Commit `80992a2`, 25 December 2026, on macOS with Node.js 22.21.0 and PostgreSQL 14.24. This is the last commit that changed code;
the commits that follow it only update documentation or merge.

- 47 of 47 tests without a database passed.
- 74 of 74 database tests passed.
- 22 of 22 browser tests passed.
- Type checks and both production builds passed.
- `npm ci` in a new checkout, without reusing installed packages, also passed on `2f02d50`, which has the same lock files.

**Emails** are captured by a simulated provider in all automated tests. Real delivery through Resend was checked by hand on
25 December 2026: sign-up code, reset link and password-change notice.

**Not measured:** code coverage and performance. There is no continuous integration yet, and PostgreSQL 16, the planned
production version, has not been tested.

## Load testing

[k6 scripts](../k6/README.md) put load on a local server. They check response times and errors, not booking correctness, and no
benchmark results are published.
