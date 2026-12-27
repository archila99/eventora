import type { Page } from "@playwright/test";
import { expect, expectFits, logIn, openFilters, openSection, rows, test } from "./fixtures";

const box = (page: Page) => page.getByRole("textbox", { name: "Search events, artists or venues" });
const posts = (page: Page) => page.locator("a[href^='/events/']");
/** The part of a title that no other event has. */
const unique = (title: string) => title.split(" ").at(-1)!;

test("visitors search while typing, clear the search, and find it again after looking at an event", async ({ page, newEvent }) => {
  const [first, second] = [await newEvent(), await newEvent()];
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Discover your next experience." })).toBeVisible();
  await expectFits(page);
  const asked: string[] = [];
  page.on("request", (r) => { const { pathname, searchParams } = new URL(r.url()); if (pathname === "/api/events") asked.push(searchParams.get("search") ?? ""); });
  await box(page).pressSequentially(`  CONCERT ${unique(first.title).toUpperCase()}`, { delay: 20 });
  await expect(posts(page)).toHaveCount(1);
  await expect(page.getByText(first.title)).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Showing 1 event");
  expect(asked.length).toBeLessThanOrEqual(3); // not one request per letter
  await expectFits(page);

  await posts(page).first().click();
  await expect(page).toHaveURL(new RegExp(`/events/${first.id}`));
  await expect(page.getByText("5 of 5 tickets available")).toBeVisible();
  await page.goBack();
  await expect(box(page)).toHaveValue(`CONCERT ${unique(first.title).toUpperCase()}`);
  await expect(posts(page)).toHaveCount(1);

  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(box(page)).toBeFocused();
  await expect(page.getByText(second.title)).toBeVisible();
  // Enter searches at once.
  await box(page).fill(unique(second.title));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`search=${unique(second.title)}`));
  await expect(posts(page)).toHaveCount(1);
});

test("a slow answer to an older search never replaces a newer one", async ({ page, newEvent }) => {
  const [slow, fast] = [await newEvent(), await newEvent()];
  await page.goto("/");
  let answered = false;
  await page.route(new RegExp(`/api/events\\?.*search=${unique(slow.title)}`), async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    answered = true;
    await route.continue().catch(() => undefined);
  });
  await box(page).fill(unique(slow.title));
  await page.keyboard.press("Enter");
  await expect(page.getByText("Searching events…")).toBeVisible();
  await box(page).fill(unique(fast.title));
  await page.keyboard.press("Enter");
  await expect(page.getByText(fast.title)).toBeVisible();
  await expect.poll(() => answered).toBe(true);
  await page.waitForTimeout(200);
  await expect(page.getByText(slow.title)).toHaveCount(0);
  await expect(posts(page)).toHaveCount(1);
});

test("filters by venue and dates, explains an empty result, and recovers from an error", async ({ page, newEvent }) => {
  const event = await newEvent();
  const { date, location } = await (await page.request.get(`/api/events/${event.id}`)).json();
  await page.goto("/");
  await openFilters(page);
  await page.getByLabel("Venue", { exact: true }).selectOption(location.id);
  await expect(posts(page)).toHaveCount(1);
  await page.getByLabel("From date").fill(date);
  await page.getByLabel("To date").fill(date);
  await expect(page).toHaveURL(new RegExp(`to=${date}`));
  await expect(page.getByText(event.title)).toBeVisible();
  await page.getByLabel("To date").fill("2020-01-01");
  await expect(page.getByRole("alert")).toContainText("The end date is before the start date");
  await expect(posts(page)).toHaveCount(1);
  await expectFits(page);
  await page.getByLabel("To date").fill("");
  await page.getByLabel("From date").fill("2095-01-01");
  await expect(page.getByText("No events match your search.")).toBeVisible();
  await expectFits(page);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByLabel("Venue", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("From date")).toHaveValue("");
  await expect(page.getByText(event.title)).toBeVisible();

  await page.route("**/api/events?*", (route) => route.fulfill({ status: 503, json: { error: "Busy" } }));
  await box(page).fill(unique(event.title));
  await expect(page.getByRole("alert")).toContainText("Events could not be loaded.");
  await page.unroute("**/api/events?*");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(posts(page)).toHaveCount(1);
  await expect(box(page)).toHaveValue(unique(event.title));
});

test("administrators search each list, and the search stays while turning pages and after a change", async ({ page, otherBrowser, newEvent, newAccount }) => {
  const event = await newEvent();
  const account = await newAccount();
  const buyer = await otherBrowser();
  await logIn(buyer, account);
  await buyer.goto(`/events/${event.id}`);
  await buyer.getByRole("button", { name: "Reserve tickets" }).click();
  await buyer.getByRole("link", { name: "Go to My reservations" }).click();
  await buyer.getByRole("button", { name: "Purchase now" }).click();
  await buyer.getByRole("button", { name: "Confirm purchase" }).click();
  await expect(buyer.getByRole("dialog", { name: "Purchase confirmed" })).toBeVisible();

  await logIn(page, await newAccount("ADMIN"));
  const addresses: string[] = [];
  page.on("request", (r) => addresses.push(r.url(), r.headers().referer ?? ""));
  page.on("framenavigated", (frame) => addresses.push(frame.url()));
  await page.goto("/admin/events");
  const cards = rows(page);
  const field = (name: string) => page.getByRole("textbox", { name });
  await field("Search events").fill(unique(event.title));
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText(event.title);
  await expect(cards).toContainText(event.id);
  await expectFits(page);
  for (const tab of ["Reservations", "Purchases"]) {
    await openSection(page, tab);
    await field(`Search ${tab.toLowerCase()}`).fill(account.email);
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText(event.title);
    await expectFits(page);
  }
  await page.getByRole("button", { name: "Refund" }).click();
  await page.getByRole("button", { name: "Refund this ticket" }).click();
  await expect(page.getByText("Ticket refunded")).toBeVisible();
  await expect(cards).toHaveCount(1); // the list was read again with the same search
  await expect(cards).toContainText("Refunded");
  await openSection(page, "Events");
  await expect(field("Search events")).toHaveValue(unique(event.title));

  await openSection(page, "Users");
  await field("Search accounts").fill("nobody has this name");
  await expect(page.getByText("No accounts match “nobody has this name”.")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(cards.first()).toBeVisible();
  const asked: string[] = [];
  await page.route("**/api/users?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    asked.push(`${query} ${decodeURIComponent(route.request().headers()["x-search"] ?? "")}`.trim());
    return route.fulfill({ json: { items: [{ id: query.get("cursor") ?? "first", name: "Person", email: "p@example.invalid", role: "USER", createdAt: "2026-01-01T00:00:00Z", emailVerifiedAt: null, deactivatedAt: null }], nextCursor: query.get("cursor") ? null : "second" } });
  });
  await page.getByLabel("Show accounts").selectOption("all");
  await field("Search accounts").fill("person");
  await expect(page.getByText("ID first")).toBeVisible();
  await expect.poll(() => asked.at(-1)).toBe("status=all person");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("ID second")).toBeVisible();
  await expect.poll(() => asked.at(-1)).toBe("status=all&cursor=second person");
  await field("Search accounts").fill("person two");
  await expect.poll(() => asked.at(-1)).toBe("status=all person two"); // back on the first page
  // A name or an email address never becomes part of an address, but a reload and the way back still find it.
  expect(addresses.filter((url) => /person|%40|@|nobody/.test(url))).toEqual([]);
  await page.reload();
  await expect(field("Search accounts")).toHaveValue("person two");
  await openSection(page, "Events");
  await page.goBack();
  await expect(field("Search accounts")).toHaveValue("person two");
});
