// Concurrent load test: health, public endpoints, login, events, my reservations.
// Usage: k6 run --include-system-env-vars -e BASE_URL=http://localhost:3001 k6/load.js
// Required: LOGIN_EMAIL and LOGIN_PASSWORD, for a throwaway account in a local test database.
// Export them in the shell; -e on the command line would leave the password in shell history.

import http from "k6/http";
import { check, sleep } from "k6";

const BASE_URL = __ENV.BASE_URL || "http://localhost:3001";
// Must equal the backend's FRONTEND_URL: changes from any other origin are refused.
const ORIGIN = __ENV.ORIGIN || "http://localhost:5173";
const { LOGIN_EMAIL, LOGIN_PASSWORD } = __ENV;
if (!LOGIN_EMAIL || !LOGIN_PASSWORD) {
  throw new Error("Set LOGIN_EMAIL and LOGIN_PASSWORD to a throwaway test account.");
}

export const options = {
  scenarios: {
    load: {
      executor: "constant-vus",
      vus: 50,
      duration: "30s",
      startTime: "0s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.1"],
    http_req_duration: ["p(95)<5000"],
  },
};

function login() {
  const res = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email: LOGIN_EMAIL, password: LOGIN_PASSWORD }),
    { headers: { "Content-Type": "application/json", Origin: ORIGIN } }
  );
  const cookie = res.cookies.eventora_session;
  if (res.status !== 200 || !cookie) throw new Error(`Login failed with status ${res.status}`);
  return cookie[0].value;
}

// One login shared by all virtual users: the server limits repeated logins to one account.
export function setup() {
  return { session: login() };
}

export default function ({ session }) {
  http.cookieJar().set(BASE_URL, "eventora_session", session);

  // Public: health
  const health = http.get(`${BASE_URL}/api/health`);
  check(health, { "health ok": (r) => r.status === 200 });

  // Public: list events
  const eventsList = http.get(`${BASE_URL}/api/events`);
  check(eventsList, { "events listed": (r) => r.status === 200 && Array.isArray(r.json("items")) });

  sleep(0.3);

  // Authenticated: list events again
  http.get(`${BASE_URL}/api/events`);

  // Get first event id for detail (if any)
  const events = eventsList.json("items") || [];
  if (events.length > 0) {
    const firstId = events[0].id;
    const detail = http.get(`${BASE_URL}/api/events/${firstId}`);
    check(detail, { "event detail ok": (r) => r.status === 200 });
  }

  // My reservations
  const myRes = http.get(`${BASE_URL}/api/reservations/my`);
  check(myRes, { "my reservations ok": (r) => r.status === 200 && Array.isArray(r.json()) });

  sleep(0.5);
}
