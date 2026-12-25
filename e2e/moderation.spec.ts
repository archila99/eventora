import { expect, expectFits, logIn, test } from "./fixtures";

test("an administrator hides and restores an event, and ticket holders keep their tickets", async ({ page, otherBrowser, newEvent, newAccount }) => {
  const event = await newEvent();
  const [customer, artist, visitor] = [await otherBrowser(), await otherBrowser(), await otherBrowser()];
  await logIn(customer, await newAccount());
  await customer.goto(`/events/${event.id}`);
  await customer.getByRole("button", { name: "Reserve tickets" }).click();
  await expect(customer.getByText("Reservation created")).toBeVisible();

  await logIn(page, await newAccount("ADMIN"));
  await page.goto("/admin");
  const row = page.locator(".card").filter({ hasText: event.title });
  await row.getByRole("button", { name: "Hide" }).click();
  await page.getByLabel(/^Reason/).fill("no");
  await page.getByRole("button", { name: "Hide this event" }).click();
  await expect(page.getByRole("dialog")).toBeVisible(); // too short
  await page.getByLabel(/^Reason/).fill("Misleading description");
  await page.getByRole("button", { name: "Hide this event" }).click();
  await expect(row).toContainText("Misleading description");
  await expectFits(page);

  await visitor.goto(`/events/${event.id}`);
  await expect(visitor.getByText("Event not found.")).toBeVisible();
  await customer.goto("/reservations");
  await expect(customer.getByText("can't be bought")).toBeVisible();
  await expect(customer.getByRole("button", { name: "Purchase now" })).toHaveCount(0);
  await logIn(artist, event.artist);
  await artist.goto("/artist");
  await expect(artist.getByRole("article", { name: event.title })).toContainText("Hidden by a moderator: Misleading description");
  await artist.getByRole("link", { name: "View" }).click();
  await expect(artist.getByRole("note")).toContainText("hidden from the public");
  await expectFits(artist);

  await row.getByRole("button", { name: "Restore" }).click();
  await page.getByLabel(/^Reason/).fill("The artist corrected it");
  await page.getByRole("button", { name: "Restore this event" }).click();
  await expect(page.getByText("Event restored")).toBeVisible();
  await row.getByRole("button", { name: "History" }).click();
  await expect(page.getByRole("dialog").getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("dialog")).toContainText("The artist corrected it");
  await visitor.reload();
  await expect(visitor.getByRole("heading", { name: event.title })).toBeVisible();
  await customer.reload();
  await expect(customer.getByRole("button", { name: "Purchase now" })).toBeVisible();
});
