# Load tests

[k6](https://grafana.com/docs/k6/latest/) scripts that put load on a **local** Eventora server. They check response times and
errors, not whether bookings are correct; the [concurrency tests](../docs/TESTING.md) do that.

Never run them against production. `load.js` signs in repeatedly, and each login adds a session row to the database.

| Script | Load | Requests |
|---|---|---|
| `smoke.js` | 20 virtual users for 10 seconds | Health, events and venues, without signing in |
| `load.js` | 50 virtual users for 30 seconds | Health, events, login, event details and the user's reservations |

## Running

[Install k6](https://grafana.com/docs/k6/latest/set-up/install-k6/), start the backend with `npm run dev:backend`, then run from
the repository root:

```bash
k6 run k6/smoke.js
```

`load.js` needs a throwaway attendee account in a local database. This reads the email address and password without showing the
password or saving either in your shell history:

```bash
read -r LOGIN_EMAIL && read -rs LOGIN_PASSWORD && export LOGIN_EMAIL LOGIN_PASSWORD
k6 run --include-system-env-vars k6/load.js
```

Both scripts use `http://localhost:3001`. To change that, add `-e BASE_URL=http://localhost:4000`. If the backend uses
a `FRONTEND_URL` other than `http://localhost:5173`, also give `load.js` that value as `-e ORIGIN=...`.

To use a different load, set it on the command line:

```bash
k6 run --vus 5 --duration 30s k6/smoke.js
```

## Reading the results

- `http_req_failed`: share of failed requests. `smoke.js` fails above 5%, and `load.js` above 10%.
- `http_req_duration`: response times. The 95th percentile must stay under 3 seconds for `smoke.js` and 5 seconds for `load.js`.

These limits are loose and only catch serious problems. They are not performance targets. To send results to a dashboard, see
[k6 results output](https://grafana.com/docs/k6/latest/results-output/).
