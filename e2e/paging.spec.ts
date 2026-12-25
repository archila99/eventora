import type { APIRequestContext, Page } from "@playwright/test";
import { expect, expectFits, test } from "./fixtures";

/** Makes events on a day of their own and shows them. Other tests run at the same time, so later days are left out. */
async function showDay(page: Page, request: APIRequestContext, count: number) {
  const { day, titles } = (await (await request.get(`/__test/events?count=${count}`)).json()) as { day: string; titles: string[] };
  await page.route(/\/api\/events\?.*fromDate=2090/, (route) => route.continue({ url: route.request().url().replace("fromDate=", "date=") }));
  await page.goto("/");
  await page.getByLabel("From date").fill(day);
  return titles;
}

test("the home page shows 24 events and adds the rest on request, without repeating one", async ({ page, request }) => {
  const titles = await showDay(page, request, 50);
  const posts = page.locator("a[href^='/events/']");
  await expect(page.getByText(titles[0])).toBeVisible();
  await expect(posts).toHaveCount(24);
  await expect(page.getByRole("status")).toHaveText("Showing 24 events");
  await expectFits(page);

  // Slow the next page down: a second press must not ask twice, and what is loaded stays visible.
  let requests = 0;
  await page.route(/\/api\/events\?.*cursor=/, async (route) => { requests++; await new Promise((r) => setTimeout(r, 300)); await route.fallback(); });
  const more = page.getByRole("button", { name: "Load more events" });
  await more.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Loading…" })).toBeVisible();
  await expect(posts).toHaveCount(24);
  await expect(posts).toHaveCount(48);
  expect(requests).toBe(1);
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(posts).toHaveCount(50);
  await expect(more).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveText("Showing all 50 events");
  await expect(page.getByRole("status")).toBeFocused();
  const links = await posts.evaluateAll((all) => all.map((a) => a.getAttribute("href")));
  expect(new Set(links).size).toBe(50);
  await expectFits(page);

  // Another filter starts again from its first page.
  await page.getByLabel("Show").selectOption("past");
  await expect(posts).toHaveCount(0);
  await page.getByLabel("Show").selectOption("upcoming");
  await expect(posts).toHaveCount(24);
  await expect(page.getByLabel("From date")).toHaveValue("");
  await expect(page.getByRole("status")).toHaveText("Showing 24 events");
});

test("past events are listed separately, and errors can be retried without losing the list", async ({ page, request, newEvent }) => {
  const event = await newEvent();
  await page.goto("/");
  await expect(page.getByText(event.title)).toBeVisible();
  await page.getByLabel("Show").selectOption("past");
  await expect(page.getByText("No past events.")).toBeVisible();
  await expect(page.getByText(event.title)).toHaveCount(0);

  await page.route("**/api/events*", (route) => route.fulfill({ status: 503, json: { error: "Busy" } }));
  await page.getByLabel("Show").selectOption("upcoming");
  await expect(page.getByRole("alert")).toContainText("Events could not be loaded.");
  await page.unroute("**/api/events*");
  await page.getByRole("button", { name: "Retry" }).click();
  await showDay(page, request, 30);
  const posts = page.locator("a[href^='/events/']");
  await expect(posts).toHaveCount(24);
  await page.route(/cursor=/, (route) => route.abort());
  await page.getByRole("button", { name: "Load more events" }).click();
  await expect(page.getByRole("alert")).toContainText("More events could not be loaded.");
  await expect(posts).toHaveCount(24);
  await page.unroute(/cursor=/);
  await page.getByRole("button", { name: "Load more events" }).click();
  await expect(posts).toHaveCount(30);
  await expect(page.getByRole("alert")).toHaveCount(0);
});
