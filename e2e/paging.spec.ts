import type { APIRequestContext, Page } from "@playwright/test";
import { expect, expectFits, logIn, test } from "./fixtures";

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
  await expect(page.getByRole("alert")).toContainText("Some events could not be loaded.");
  await expect(posts).toHaveCount(24);
  await page.unroute(/cursor=/);
  await page.getByRole("button", { name: "Load more events" }).click();
  await expect(posts).toHaveCount(30);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a reply finds its place once the older comment is loaded", async ({ page, request, newEvent }) => {
  const event = await newEvent();
  await request.get(`/__test/comments?event=${event.id}`);
  await page.goto(`/events/${event.id}`);
  const comments = page.getByRole("article");
  await expect(comments).toHaveCount(200);
  await expect(comments.first()).toContainText("In reply to an older comment");
  await page.getByRole("button", { name: "Load more comments" }).click();
  await expect(comments).toHaveCount(201);
  await expect(page.getByText("In reply to an older comment")).toHaveCount(0);
  await expect(page.getByRole("listitem").filter({ has: page.getByText("Remark 0.", { exact: true }) }).getByText("Remark 200.")).toBeVisible();
  await expectFits(page);
});

test("conversations about withdrawn and hidden comments stay together across pages", async ({ page, request, newEvent }) => {
  const event = await newEvent();
  await request.get(`/__test/comments?event=${event.id}&moderated=1`);
  await page.goto(`/events/${event.id}`);
  const comments = page.getByRole("article");
  await expect(comments).toHaveCount(200);
  // Only the withdrawn comment is not loaded yet. The conversation below the hidden one is already in place.
  await expect(page.getByText("In reply to an older comment")).toHaveCount(1);
  await expect(page.getByRole("listitem").filter({ has: page.getByText("Remark 198.", { exact: true }) }).getByText("Remark 199.")).toBeVisible();
  await page.getByRole("button", { name: "Load more comments" }).click();
  await expect(comments).toHaveCount(201);
  await expect(page.getByText("In reply to an older comment")).toHaveCount(0);
  const withdrawn = page.getByRole("listitem").filter({ has: page.getByText("This comment was withdrawn by its author.") });
  await expect(withdrawn.getByText("Remark 200.")).toBeVisible();
  await expect(withdrawn.getByRole("article")).toHaveCount(2);
  const hidden = page.getByRole("listitem").filter({ has: page.getByText("This comment was hidden by a moderator.") });
  await expect(hidden.getByRole("article")).toHaveCount(3);
  await expect(page.getByText(/Remark [01]\.$/)).toHaveCount(0); // nobody else may read them
  await expectFits(page);
});

test("administrators turn pages, keep their filter, and never end up on an empty page", async ({ page, newAccount }) => {
  await logIn(page, await newAccount("ADMIN"));
  // The other tests change real accounts at the same time, so these come from the test.
  let accounts = Array.from({ length: 101 }, (_, i) => ({ id: `u${i}`, name: `Person ${i}`, email: `p${i}@example.invalid`, role: "USER", createdAt: "2026-01-01T00:00:00Z", emailVerifiedAt: "2026-01-01T00:00:00Z", deactivatedAt: null }));
  const asked: string[] = [];
  await page.route("**/api/users?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    asked.push(query.toString());
    const from = Number(query.get("cursor") ?? 0);
    return route.fulfill({ json: { items: accounts.slice(from, from + 50), nextCursor: accounts.length > from + 50 ? String(from + 50) : null } });
  });
  await page.route("**/api/admin/users/*/deactivate", (route) => {
    accounts = accounts.filter((a) => !route.request().url().includes(`/${a.id}/`));
    return route.fulfill({ json: { message: "ok", changed: true } });
  });
  await page.goto("/admin");
  await page.getByRole("button", { name: "Users" }).click();
  await page.getByLabel("Show accounts").selectOption("all");
  const cards = page.locator(".card").filter({ hasText: "Joined" });
  const next = page.getByRole("button", { name: "Next" });
  const previous = page.getByRole("button", { name: "Previous" });
  await expect(cards).toHaveCount(50);
  await expect(previous).toHaveAttribute("aria-disabled", "true");
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(cards.first()).toContainText("Person 50 ");
  await expect(page.getByText("Page 2").first()).toBeFocused();
  await expectFits(page);
  await next.click();
  await expect(cards).toHaveCount(1);
  await expect(next).toHaveAttribute("aria-disabled", "true");
  expect(asked.slice(-2)).toEqual(["status=all&cursor=50", "status=all&cursor=100"]);

  // Removing the only account on page 3 leads back to page 2, which is the last one now.
  await cards.getByRole("button", { name: "Deactivate" }).click();
  await page.getByLabel(/^Reason/).fill("Paging test");
  await page.getByRole("button", { name: "Deactivate this account" }).click();
  await expect(cards).toHaveCount(50);
  await expect(page.getByRole("navigation", { name: "Pages" })).toContainText("Page 2");
  await expect(next).toHaveAttribute("aria-disabled", "true");
  await previous.click();
  await expect(cards.first()).toContainText("Person 0 ");
  await next.click();
  await expect(cards.first()).toContainText("Person 50 ");
  await page.getByLabel("Show accounts").selectOption("active");
  await expect(cards.first()).toContainText("Person 0 ");
  expect(asked.at(-1)).toBe("status=active");
});
