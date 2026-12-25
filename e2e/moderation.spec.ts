import { expect, expectFits, logIn, rows, test } from "./fixtures";

test("an administrator hides and restores an event, and ticket holders keep their tickets", async ({ page, otherBrowser, newEvent, newAccount }) => {
  const event = await newEvent();
  const [customer, artist, visitor] = [await otherBrowser(), await otherBrowser(), await otherBrowser()];
  await logIn(customer, await newAccount());
  await customer.goto(`/events/${event.id}`);
  await customer.getByRole("button", { name: "Reserve tickets" }).click();
  await expect(customer.getByText("Reservation created")).toBeVisible();

  await logIn(page, await newAccount("ADMIN"));
  await page.goto("/admin/events");
  const row = rows(page, event.title);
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
  await artist.goto("/artist/events");
  await expect(artist.getByRole("article", { name: event.title })).toContainText("Hidden by a moderator: Misleading description");
  await artist.getByRole("article", { name: event.title }).getByRole("link", { name: "View" }).click();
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

test("comments can be withdrawn and moderated without losing the replies", async ({ page, otherBrowser, newEvent, newAccount }) => {
  const event = await newEvent();
  const [author, replier, visitor] = [await otherBrowser(), await otherBrowser(), await otherBrowser()];
  await logIn(author, await newAccount());
  await author.goto(`/events/${event.id}`);
  for (const text of ["First words", "Harsh words"]) {
    await author.getByLabel("Add a comment").fill(text);
    await author.getByRole("button", { name: "Post comment" }).click();
    await expect(author.getByRole("article").filter({ hasText: text })).toBeVisible();
  }
  await logIn(replier, await newAccount());
  await replier.goto(`/events/${event.id}`);
  await replier.getByRole("article").filter({ hasText: "First words" }).getByRole("button", { name: "Reply" }).click();
  await replier.getByLabel("Your reply").fill("A thoughtful reply");
  await replier.getByRole("button", { name: "Post reply" }).click();
  await expect(replier.getByText("A thoughtful reply")).toBeVisible();
  await expect(replier.getByRole("button", { name: "Hide" })).toHaveCount(0);

  await author.getByRole("article").filter({ hasText: "First words" }).getByRole("button", { name: "Withdraw" }).click();
  await author.getByRole("button", { name: "Withdraw this comment" }).click();
  await expect(author.getByText("This comment was withdrawn by its author.")).toBeVisible();
  await expect(author.getByText("A thoughtful reply")).toBeVisible();

  await logIn(page, await newAccount("ADMIN"));
  await page.goto(`/events/${event.id}`);
  const harsh = page.getByRole("article").filter({ hasText: "Harsh words" });
  await harsh.getByRole("button", { name: "Hide" }).click();
  await page.getByLabel(/^Reason/).fill("Insults another person");
  await page.getByRole("button", { name: "Hide this comment" }).click();
  await expect(harsh).toContainText("Insults another person");
  await expectFits(page);
  await visitor.goto(`/events/${event.id}`);
  await expect(visitor.getByText("This comment was hidden by a moderator.")).toBeVisible();
  await expect(visitor.getByText("A thoughtful reply")).toBeVisible();
  await expect(visitor.getByText("Harsh words")).toHaveCount(0);
  await expect(visitor.getByText("Insults another person")).toHaveCount(0);
  await author.reload();
  await expect(author.getByText("A moderator hid your comment.")).toContainText("Insults another person");

  await harsh.getByRole("button", { name: "Restore" }).click();
  await page.getByLabel(/^Reason/).fill("Hidden by mistake");
  await page.getByRole("button", { name: "Restore this comment" }).click();
  await expect(page.getByText("Comment restored")).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByText("Harsh words")).toBeVisible();
});
