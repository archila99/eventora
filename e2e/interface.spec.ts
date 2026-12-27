import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { card, confirm, expect, expectFits, expectSignedIn, logIn, logOut, openFilters, openSection, rows, test } from "./fixtures";

const PAGES = {
  VISITOR: ["/", "/?search=nothing+matches+this", "/login", "/register", "/forgot-password", "/reset-password", "/privacy", "/terms"],
  USER: ["/reservations", "/tickets", "/account"],
  ARTIST: ["/artist", "/artist/events", "/artist/events/new"],
  ADMIN: ["/admin", "/admin/events", "/admin/reservations", "/admin/purchases", "/admin/users", "/admin/venues", "/admin/time-slots", "/admin/audit"],
};
const settled = async (page: Page) => {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator(".animate-pulse")).toHaveCount(0);
};

for (const role of ["VISITOR", "USER", "ARTIST", "ADMIN"] as const) {
  test(`${role.toLowerCase()} pages fit every width and pass the automatic accessibility checks, by day and by night`, async ({ page, newAccount, newEvent }, info) => {
    // Administrators have the most pages, and a slow CI machine needs over a minute for them.
    test.setTimeout(role === "ADMIN" ? 120_000 : 60_000);
    const event = await newEvent();
    if (role !== "VISITOR") await logIn(page, role === "ARTIST" ? event.artist : await newAccount(role));
    const titles = new Set<string>();
    for (const path of [...PAGES[role], `/events/${event.id}`]) {
      await page.goto(path);
      await settled(page);
      titles.add(await page.title());
      expect(await page.title(), path).toContain("Eventora");
      // The phone project covers 320 pixels.
      for (const width of info.project.name.endsWith("phone") ? [320] : [375, 390, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await expectFits(page);
      }
      for (const dark of [false, true]) {
        await page.evaluate((on) => document.documentElement.classList.toggle("dark", on), dark);
        await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
        const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(violations.map((v) => `${path} ${dark ? "night" : "day"} ${v.id}: ${v.nodes.map((n) => n.target + " " + n.any[0]?.message).slice(0, 3).join(" | ")}`)).toEqual([]);
      }
    }
    expect(titles.size).toBeGreaterThanOrEqual(PAGES[role].length); // each page names its tab
  });
}

test("the header offers each person their own places, also as a menu that the keyboard can leave", async ({ page, otherBrowser, newAccount }, info) => {
  const expected = { VISITOR: ["Discover"], USER: ["Discover", "Reservations", "My tickets"], ARTIST: ["Discover", "Artist dashboard"], ADMIN: ["Discover", "Administration"] };
  const phone = info.project.name.endsWith("phone");
  await Promise.all((Object.keys(expected) as Array<keyof typeof expected>).map(async (role) => {
    const tab = role === "VISITOR" ? page : await otherBrowser();
    if (role !== "VISITOR") await logIn(tab, await newAccount(role));
    await tab.goto("/");
    const open = tab.getByRole("button", { name: "Open menu" });
    if (phone) await open.press("Enter");
    const nav = tab.getByRole("navigation", { name: "Main" });
    const names = [...expected[role], ...(phone && role === "ARTIST" ? ["My events", "Create event"] : []), ...(phone && role !== "VISITOR" ? ["Account settings"] : [])];
    await expect(nav.getByRole("link")).toHaveText(names);
    await expect(nav.getByRole("link", { name: "Discover" })).toHaveAttribute("aria-current", "page");
    if (!phone) return;
    await tab.keyboard.press("Escape");
    await expect(tab.getByRole("dialog", { name: "Menu" })).toHaveCount(0);
    await expect(open).toBeFocused();
    await open.click();
    await nav.getByRole("link").last().click();
    await expect(tab.getByRole("dialog", { name: "Menu" })).toHaveCount(0);
  }));
});

test("keyboard users skip the header, and a new page starts at its top", async ({ page, newEvent, browserName }) => {
  const event = await newEvent();
  await page.goto(`/?search=${encodeURIComponent(event.title)}`);
  await settled(page);
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab"); // Safari steps over links otherwise
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
  await page.evaluate(() => window.scrollTo(0, 400));
  await page.getByRole("link", { name: event.title }).click();
  await expect(page.getByRole("heading", { level: 1, name: event.title })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.locator("main")).toBeFocused();
  await expect(page).toHaveTitle(`${event.title} · Eventora`);
});

test("logging in leads back to the event, and the password can be shown", async ({ page, newEvent, newAccount }) => {
  const event = await newEvent();
  const account = await newAccount();
  await page.goto(`/events/${event.id}`);
  await page.getByRole("link", { name: "Log in to reserve" }).click();
  await page.getByLabel("Email").fill(account.email);
  const password = page.getByLabel("Password", { exact: true });
  await password.fill(account.password);
  await page.getByRole("button", { name: "Show characters" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide characters" }).click();
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`/events/${event.id}`);
  await expect(page.getByRole("button", { name: "Reserve tickets" })).toBeVisible();
});

test("what is typed on the login page stays while the session is still being checked", async ({ page, newAccount }) => {
  const account = await newAccount();
  let answer = () => {};
  const waiting = new Promise<void>((r) => { answer = r; });
  await page.route("**/api/auth/me", async (route) => { await waiting; await route.continue(); });
  await page.goto("/login");
  await page.getByLabel("Email").pressSequentially(account.email);
  const replied = page.waitForResponse("**/api/auth/me");
  answer();
  await replied;
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await expect(page.getByLabel("Email")).toHaveValue(account.email);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/login/);
});

test("a purchase is explained before it happens, is sent once, and ends with the tickets", async ({ page, newEvent, newAccount }) => {
  const event = await newEvent();
  await logIn(page, await newAccount());
  await page.goto(`/events/${event.id}`);
  await page.getByLabel("Quantity").selectOption("2");
  await page.getByRole("button", { name: "Reserve tickets" }).click();
  await expect(page.getByRole("status")).toContainText(/Held until \d\d:\d\d/);
  await page.getByRole("link", { name: "Go to My reservations" }).click();
  await expect(card(page, event.title)).toContainText(/\((10:00|9:\d\d) left\)/);
  await expect(card(page, event.title)).toContainText("Active");

  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Purchase now" }).press("Enter");
  await expect(dialog).toContainText("This is a simulated purchase.");
  await expect(dialog).toContainText(event.title);
  await expect(dialog.getByRole("definition").last()).toHaveText("2");
  await expectFits(page);
  await dialog.getByRole("button", { name: "Go back" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Purchase now" })).toBeFocused();

  let sent = 0;
  await page.route("**/api/tickets/purchase/*", async (route) => { sent++; await new Promise((r) => setTimeout(r, 300)); await route.continue(); });
  await page.getByRole("button", { name: "Purchase now" }).click();
  await dialog.getByRole("button", { name: "Confirm purchase" }).dblclick();
  await expect(page.getByRole("dialog", { name: "Purchase confirmed" })).toContainText("2 tickets are yours.");
  expect(sent).toBe(1);
  await expect(dialog.getByText("Ticket ID")).toHaveCount(2);
  await dialog.getByRole("link", { name: "View my tickets" }).click();
  await expect(card(page, event.title)).toHaveCount(2);
  await expect(card(page, event.title).first()).toContainText("Valid");
});

test("a new customer signs up, finds an event, buys a ticket, looks back at it, and logs out", async ({ page, newEvent, emailTo }) => {
  const event = await newEvent();
  const email = `browser_${crypto.randomUUID()}@example.invalid`;
  await page.goto("/register");
  await page.getByLabel("Name").fill("Robin Hale");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Quartz-lemur-42");
  await confirm(page);
  await page.getByRole("button", { name: "Register" }).click();
  await page.getByLabel("Verification code").fill((await emailTo(email, "verificationCode")).code!);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL("/");
  await logOut(page);
  await expectSignedIn(page, false);
  await logIn(page, { email, password: "Quartz-lemur-42" });

  await page.goto("/");
  await page.getByRole("textbox", { name: "Search events, artists or venues" }).fill(event.title);
  await page.getByRole("link", { name: event.title }).click();
  await page.getByRole("button", { name: "Reserve tickets" }).click();
  await page.getByRole("link", { name: "Go to My reservations" }).click();
  await page.getByRole("button", { name: "Purchase now" }).click();
  await page.getByRole("button", { name: "Confirm purchase" }).click();
  await page.getByRole("link", { name: "View my tickets" }).click();
  await expect(card(page, event.title)).toContainText("Simulated ticket");
  await page.goto("/reservations");
  await expect(card(page, event.title)).toContainText("Purchased");
  await page.goto("/account");
  await expect(page.getByText(email)).toBeVisible();
  await logOut(page);
  await page.goto("/tickets");
  await expect(page).toHaveURL(/\/login$/);
});

test("a reservation whose time is up can't be bought, and a sold-out event can't be booked", async ({ page, newEvent, newAccount }) => {
  const event = await newEvent();
  await logIn(page, await newAccount());
  await page.goto(`/events/${event.id}`);
  await page.getByRole("button", { name: "Reserve tickets" }).click();
  await expect(page.getByText("Reservation created")).toBeVisible();
  await page.route("**/api/reservations/my*", async (route) => {
    const reply = await (await route.fetch()).json();
    for (const r of reply.items) r.expiresAt = new Date(Date.now() + 2500).toISOString();
    await route.fulfill({ json: reply });
  });
  await page.goto("/reservations");
  await expect(page.getByRole("button", { name: "Purchase now" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Purchase now" })).toHaveCount(0);
  await expect(card(page, event.title)).toContainText("Expired");

  // As if others held the rest.
  const soldOut = (e: object) => ({ ...e, taken: 5, available: 0, imageUrl: "/images/missing.jpg" });
  await page.route(`**/api/events/${event.id}`, async (route) => route.fulfill({ json: soldOut(await (await route.fetch()).json()) }));
  await page.route("**/api/events?*", async (route) => { const reply = await (await route.fetch()).json(); await route.fulfill({ json: { ...reply, items: reply.items.map(soldOut) } }); });
  await page.goto(`/?search=${encodeURIComponent(event.title)}`);
  await expect(card(page, event.title)).toContainText("Sold out");
  await expect(card(page, event.title).locator("img")).toHaveCount(0); // the picture is missing, so a neutral one is drawn
  await expectFits(page);
  await page.getByRole("link", { name: event.title }).click();
  await expect(page.getByText("No tickets are available at the moment.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reserve tickets" })).toHaveCount(0);
});

test("active filters are named and can be removed one by one", async ({ page, newEvent }) => {
  const event = await newEvent();
  const { location } = await (await page.request.get(`/api/events/${event.id}`)).json();
  await page.goto(`/?venue=${location.id}&from=2026-01-05`);
  await expect(page.getByRole("button", { name: `Remove filter: ${location.name}` })).toBeVisible();
  await page.getByRole("button", { name: "Remove filter: From Mon, 5 Jan 2026" }).click();
  await expect(page).toHaveURL(`/?venue=${location.id}`);
  await openFilters(page);
  await expect(page.getByLabel("From date")).toHaveValue("");
  await expect(page.getByLabel("Venue", { exact: true })).toHaveValue(location.id);
  await expect(card(page, event.title)).toHaveCount(1);
});

test("administrators edit, deactivate and activate a venue, and see why a change is refused", async ({ page, newAccount, newEvent }) => {
  const event = await newEvent();
  const { location } = await (await page.request.get(`/api/events/${event.id}`)).json();
  await logIn(page, await newAccount("ADMIN"));
  await openSection(page, "Venues");
  const row = rows(page, location.name);
  await row.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Name").fill("Another name");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toContainText("its name can't change");
  await page.getByLabel("Name").fill(location.name);
  await page.getByLabel("Maximum capacity").fill("77");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(row).toContainText("Up to 77 people");
  await row.getByRole("button", { name: "Deactivate" }).click();
  await page.getByRole("button", { name: "Go back" }).click();
  await expect(row).not.toContainText("Inactive"); // nothing happens before the question is answered
  await row.getByRole("button", { name: "Deactivate" }).click();
  await page.getByRole("button", { name: "Deactivate this venue" }).click();
  await expect(row).toContainText("Inactive");
  await row.getByRole("button", { name: "Activate" }).click();
  await page.getByRole("button", { name: "Activate this venue" }).click();
  await expect(row).not.toContainText("Inactive");
});
