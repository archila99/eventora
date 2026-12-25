import type { Page } from "@playwright/test";
import { expect, expectFits, test } from "./fixtures";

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
