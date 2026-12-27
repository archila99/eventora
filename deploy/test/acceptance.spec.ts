/** The main journeys through the production containers and the production Nginx configuration. The rest is covered by e2e/. */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { fakeTurnstile } from "../../e2e/bot-check";
import { confirm } from "../../e2e/fixtures";

const PASSWORD = process.env.ACCEPTANCE_PASSWORD!;
const run = crypto.randomUUID().slice(0, 8);
const title = `Acceptance show ${run}`;

type Reply = { status: number; body: any };
/** Sends an API request from the page itself, so with the browser's real cookies and origin. */
const call = (page: Page, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> =>
  page.evaluate(async ([method, path, body, headers]) => {
    const r = await fetch(`/api${path}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [method, path, body, headers] as const);

async function newPage(browser: Browser) {
  const context = await browser.newContext();
  await fakeTurnstile(context);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) problems.push(m.text()); });
  return { page, problems };
}

async function signUp(page: Page, role: "USER" | "ARTIST") {
  const email = `${role.toLowerCase()}-${run}@example.invalid`;
  await page.goto("/register");
  await page.locator("input[autocomplete=name]").fill(`Test ${role.toLowerCase()}`);
  await page.locator("input[type=email]").fill(email);
  await page.locator("input[type=password]").fill(PASSWORD);
  await page.locator(`input[name=role][value=${role}]`).check();
  await confirm(page);
  await page.getByRole("button", { name: "Register" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
  const emails = (await (await fetch(`http://127.0.0.1:${process.env.ACCEPTANCE_MAIL_PORT}`)).json()) as Array<{ to: string[]; from: string; text: string }>;
  const sent = emails.filter((m) => m.to[0] === email);
  expect(sent).toHaveLength(1);
  expect(sent[0].from).toBe("Eventora <noreply@eventora.alibekkerimov.dev>");
  await page.getByLabel("Verification code").fill(/\b\d{6}\b/.exec(sent[0].text)![0]);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL(role === "ARTIST" ? "/artist" : "/");
  return email;
}

test("the frontend, its files and direct links are served with security headers", async ({ page }) => {
  const files: Array<{ type: string; status: number }> = [];
  page.on("response", (r) => { if (r.url().includes("/assets/")) files.push({ type: r.headers()["content-type"], status: r.status() }); });
  const home = await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(files.some((f) => f.type.includes("javascript"))).toBe(true);
  expect(files.some((f) => f.type.includes("css"))).toBe(true);
  expect(files.every((f) => f.status === 200)).toBe(true);
  const headers = home!.headers();
  expect(headers["content-security-policy"]).toContain("default-src 'self'");
  expect(headers["strict-transport-security"]).toBe("max-age=31536000");
  expect(headers["x-powered-by"]).toBeUndefined();
  const image = await page.goto("/images/city-1.webp");
  expect(image!.headers()["content-type"]).toBe("image/webp");
  expect(headers["content-security-policy"]).toContain("script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com;");
  const direct: Array<[string, string | RegExp]> = [["/login", "Sign in"], ["/register", "Create account"], ["/forgot-password", "Forgot password"], ["/privacy", "privacy@acceptance.test"], ["/terms", "Tickets are simulated."], ["/events/none", /not found/i]];
  for (const [path, words] of direct) {
    expect((await page.goto(path))!.status(), path).toBe(200);
    await page.reload();
    await expect(page.getByText(words).first(), path).toBeVisible();
  }
  await page.goto("/account");
  await expect(page).toHaveURL(/\/login$/);
  expect((await call(page, "GET", "/nothing-here")).status).toBe(404);
});

test("an administrator, an artist and a customer take an event from venue to ticket", async ({ browser }) => {
  const admin = await newPage(browser); const artist = await newPage(browser); const customer = await newPage(browser);

  await admin.page.goto("/login");
  await admin.page.locator("input[type=email]").fill(process.env.ACCEPTANCE_ADMIN!);
  await admin.page.locator("input[type=password]").fill(PASSWORD);
  await admin.page.getByRole("button", { name: "Sign in" }).click();
  await expect(admin.page).not.toHaveURL(/login/);
  const [cookie] = await admin.page.context().cookies();
  expect(cookie).toMatchObject({ name: "__Host-session", secure: true, httpOnly: true, sameSite: "Lax", domain: "eventora.alibekkerimov.dev" });
  const venue = await call(admin.page, "POST", "/locations", { name: `Hall ${run}`, maxCapacity: 50 });
  expect(venue.status, JSON.stringify(venue.body)).toBeLessThan(300);
  const slot = await call(admin.page, "POST", "/time-slots", { name: `Slot ${run}`, startTime: "13:00", endTime: "17:00" });
  expect(slot.status, JSON.stringify(slot.body)).toBeLessThan(300);

  await signUp(artist.page, "ARTIST");
  await artist.page.goto("/artist/events");
  await artist.page.getByRole("link", { name: "Create an event" }).click();
  await artist.page.getByLabel("Event title").fill(title);
  await artist.page.getByRole("combobox", { name: "Venue" }).fill(`Hall ${run}`);
  await artist.page.getByRole("option", { name: `Hall ${run}` }).click();
  await artist.page.getByLabel("Event date").fill(new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10));
  await artist.page.getByLabel("Ticket capacity").fill("5");
  await artist.page.getByRole("button", { name: "Choose an image" }).click();
  await artist.page.getByRole("button", { name: "Image 1" }).click();
  await artist.page.getByLabel("Start time").selectOption({ label: `13:00–17:00 · Slot ${run}` });
  await artist.page.getByRole("button", { name: "Publish event" }).click();
  await expect(artist.page.getByRole("article", { name: title })).toBeVisible();

  const email = await signUp(customer.page, "USER");
  await customer.page.goto(`/?search=${encodeURIComponent(title)}`);
  await expect(customer.page.getByText(title)).toBeVisible();
  const found = await call(customer.page, "GET", `/events?search=${encodeURIComponent(title)}`);
  expect(found.body.items).toHaveLength(1);
  await customer.page.goto(`/events/${found.body.items[0].id}`);
  await customer.page.locator("select").selectOption("2");
  await customer.page.getByRole("button", { name: "Reserve tickets" }).click();
  await expect(customer.page.getByText("Reservation created")).toBeVisible();
  await customer.page.goto("/reservations");
  await customer.page.getByRole("button", { name: "Purchase now" }).click();
  await customer.page.getByRole("button", { name: "Confirm purchase" }).click();
  await expect(customer.page.getByText("Purchased", { exact: true })).toBeVisible();
  await customer.page.goto("/tickets");
  await expect(customer.page.getByRole("article").filter({ hasText: title })).toHaveCount(2);

  // Administration is for administrators only.
  for (const path of ["/admin/audit", "/admin/purchases", "/admin/events"]) {
    expect((await call(customer.page, "GET", path)).status, path).toBe(403);
    expect((await call(artist.page, "GET", path)).status, path).toBe(403);
    expect((await call(admin.page, "GET", path)).status, path).toBe(200);
  }
  expect((await call(customer.page, "POST", "/locations", { name: "No", maxCapacity: 5 })).status).toBe(403);
  await admin.page.goto("/admin");
  await expect(admin.page.getByRole("heading", { level: 1 })).toBeVisible();

  // The session ends on the server, not only in the browser.
  expect((await call(customer.page, "POST", "/auth/logout")).status).toBe(200);
  expect((await call(customer.page, "GET", "/tickets/my")).status).toBe(401);
  expect((await call(customer.page, "POST", "/auth/login", { email, password: PASSWORD })).status).toBe(200);
  for (const who of [admin, artist, customer]) expect(who.problems).toEqual([]);
});

test("nobody gets an email without the bot check", async ({ page }) => {
  await page.goto("/login");
  const person = { email: `robot-${run}@example.invalid`, password: PASSWORD, name: "Robot", role: "USER", isAdult: true, acceptsTerms: true };
  for (const botToken of [undefined, "ok|register|elsewhere.test|1", "ok|password_reset|eventora.alibekkerimov.dev|2", "bad|register|eventora.alibekkerimov.dev|3"]) {
    expect((await call(page, "POST", "/auth/register", { ...person, botToken })).status).toBe(400);
    if (!botToken?.includes("password_reset")) expect((await call(page, "POST", "/auth/password/forgot", { email: person.email, botToken })).status).toBe(400);
  }
  const emails = (await (await fetch(`http://127.0.0.1:${process.env.ACCEPTANCE_MAIL_PORT}`)).json()) as Array<{ to: string[] }>;
  expect(emails.filter((m) => m.to[0] === person.email)).toEqual([]);
});

test("a visitor can't get around the limits with invented addresses", async ({ page }) => {
  await page.goto("/login");
  const statuses: number[] = [];
  for (let i = 1; i <= 6; i++) {
    const forged = { "X-Forwarded-For": `203.0.113.${i}`, "X-Real-IP": `203.0.113.${i}`, Forwarded: `for=203.0.113.${i}` };
    statuses.push((await call(page, "POST", "/auth/login", { email: `nobody-${run}@example.invalid`, password: "Wrong-password-1" }, forged)).status);
  }
  expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  // Nginx: a burst of reading is slowed down too.
  const burst = await page.evaluate(() => Promise.all(Array.from({ length: 120 }, () => fetch("/api/health").then((r) => r.status))));
  expect(burst).toContain(429);
  expect(burst).toContain(200);
});
