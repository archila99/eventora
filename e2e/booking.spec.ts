import type { Page } from "@playwright/test";
import { expect, expectFits, expectSignedIn, logIn, test } from "./fixtures";

const card = (page: Page, title: string) => page.locator(".card").filter({ hasText: title });

async function reserve(page: Page, event: { id: string }, quantity: number) {
  await page.goto(`/events/${event.id}`);
  await page.locator("select").selectOption(String(quantity));
  await expectFits(page);
  await page.getByRole("button", { name: "Reserve tickets" }).click();
}

async function buy(page: Page, title: string) {
  await page.goto("/reservations");
  await expectFits(page);
  await card(page, title).getByRole("button", { name: "Purchase now" }).click();
  await page.getByRole("button", { name: "Confirm purchase" }).click();
  await expect(card(page, title).getByText("CONVERTED")).toBeVisible();
}

test("anyone can browse events, but needs an account to reserve or comment", async ({ page, newEvent, newAccount }) => {
  const event = await newEvent();
  await page.goto("/");
  await expect(page.getByText(event.title)).toBeVisible();
  await expectFits(page);
  await page.goto(`/events/${event.id}`);
  await expect(page.getByText("5 of 5 tickets available")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reserve tickets" })).toHaveCount(0);
  await expect(page.getByText("Log in to comment")).toBeVisible();
  await expect(page.getByRole("link", { name: "Log in to reserve" })).toBeVisible();

  await logIn(page, await newAccount());
  await page.goto(`/events/${event.id}`);
  await page.getByLabel("Add a comment").fill("<b>Looking forward</b> to it");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("<b>Looking forward</b> to it")).toBeVisible();
  await page.getByRole("button", { name: "Withdraw" }).click();
  await page.getByRole("button", { name: "Withdraw this comment" }).click();
  await expect(page.getByText("This comment was withdrawn by its author.")).toBeVisible();
  await expect(page.getByText("Looking forward")).toHaveCount(0);
});

test("reserving and buying tickets, up to two each", async ({ page, newEvent, newAccount }) => {
  const event = await newEvent();
  await logIn(page, await newAccount());
  await reserve(page, event, 2);
  await expect(page.getByText("Reservation created")).toBeVisible();
  await page.reload();
  await expect(page.getByText("3 of 5 tickets available")).toBeVisible();
  await buy(page, event.title);
  await page.goto("/tickets");
  await expect(card(page, event.title)).toHaveCount(2);
  await expectFits(page);
  await reserve(page, event, 1);
  await expect(page.getByText("Reservation created")).toHaveCount(0);
  await expect(page.locator(".text-message-error")).toBeVisible();
});

test("an administrator adds a venue and an artist posts an event there", async ({ page, otherBrowser, newAccount }) => {
  const name = `Hall ${crypto.randomUUID().slice(0, 8)}`;
  await logIn(page, await newAccount("ADMIN"));
  await page.goto("/admin");
  await page.getByRole("button", { name: "Locations" }).click();
  await page.getByRole("button", { name: "Add location" }).click();
  await page.locator("form input").first().fill(name);
  await page.getByRole("button", { name: "Create location" }).click();
  await expect(page.getByText(`${name} — max 100`)).toBeVisible();
  await page.getByRole("button", { name: "Time slots" }).click();
  await page.getByRole("button", { name: "Add time slot" }).click();
  await page.locator("form input").first().fill(name);
  await page.getByRole("button", { name: "Create time slot" }).click();
  await expect(page.getByText(`${name} — 13:00–17:00`)).toBeVisible();

  const artist = await otherBrowser();
  await logIn(artist, await newAccount("ARTIST"));
  await artist.goto("/artist");
  const post = async (title: string) => {
    await artist.getByRole("link", { name: "Create an event" }).click();
    await artist.getByLabel("Event title").fill(title);
    await artist.getByRole("combobox", { name: "Venue" }).fill(name);
    await artist.getByRole("option", { name }).click();
    await artist.getByLabel("Event date").fill(new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10));
    await artist.getByLabel("Ticket capacity").fill("50");
    await artist.getByRole("button", { name: "Choose an image" }).click();
    await artist.getByRole("button", { name: "Image 1" }).click();
  };
  const slot = artist.getByLabel("Start time");
  await post(`Show at ${name}`);
  await slot.selectOption({ label: `13:00–17:00 · ${name}` });
  await artist.getByRole("button", { name: "Publish event" }).click();
  await expect(artist.getByRole("article", { name: `Show at ${name}` })).toBeVisible();
  // The same place and time is no longer offered. event-form.spec.ts tests that the server refuses it too.
  await post("Same place and time");
  await expect(slot.getByRole("option", { name: `13:00–17:00 · ${name} (You have an event at this time)` })).toBeDisabled();
  await artist.getByRole("button", { name: "Publish event" }).click();
  await expect(artist.getByText("Choose a start time")).toBeVisible();
  await page.goto(`/?search=${encodeURIComponent(name)}`); // other tests' events can fill the first page
  await expect(page.getByText(`Show at ${name}`)).toBeVisible();
});

test("an administrator refunds a ticket, changes capacity, cancels an event and deactivates a user", async ({ page, otherBrowser, newEvent, newAccount }) => {
  const event = await newEvent();
  const account = await newAccount();
  const buyer = await otherBrowser();
  await logIn(buyer, account);
  await reserve(buyer, event, 1);
  await expect(buyer.getByText("Reservation created")).toBeVisible();
  await buy(buyer, event.title);

  await logIn(page, await newAccount("ADMIN"));
  await page.goto("/admin");
  await page.getByRole("button", { name: "Purchases" }).click();
  await card(page, account.email).getByRole("button", { name: "Refund" }).click();
  await expect(page.getByText("Ticket refunded")).toBeVisible();
  await buyer.goto("/tickets");
  await expect(card(buyer, event.title)).toContainText("An administrator refunded this ticket.");

  await page.getByRole("button", { name: "Events", exact: true }).click();
  await card(page, event.title).getByRole("button", { name: "Override capacity" }).click();
  await card(page, event.title).getByRole("spinbutton").fill("9");
  await card(page, event.title).getByRole("button", { name: "Set" }).click();
  await expect(page.getByText("Capacity: 0/9")).toBeVisible();
  await card(page, event.title).getByRole("button", { name: "Override capacity" }).click();
  await card(page, event.title).getByRole("spinbutton").fill("500");
  await card(page, event.title).getByRole("button", { name: "Set" }).click();
  await expect(page.getByRole("alert")).toContainText("cannot exceed location maximum");
  await card(page, event.title).getByRole("button", { name: "Cancel event" }).click();
  await page.getByLabel(/^Reason/).fill("The venue was flooded");
  await page.getByRole("button", { name: "Cancel this event" }).click();
  await expect(page.getByText("Event cancelled")).toBeVisible();
  await expect(card(page, event.title)).toContainText("The venue was flooded");
  await buyer.goto("/");
  await expect(buyer.getByRole("heading", { name: "Events" })).toBeVisible();
  await expect(buyer.getByText("Loading events…")).toHaveCount(0);
  await expect(buyer.getByText(event.title)).toHaveCount(0);

  await page.getByRole("button", { name: "Users" }).click();
  await expect(card(page, account.email)).toBeVisible();
  await expectFits(page);
  await card(page, account.email).getByRole("button", { name: "Deactivate" }).click();
  await page.getByLabel(/^Reason/).fill("Requested by the owner");
  await page.getByRole("button", { name: "Deactivate this account" }).click();
  await expect(page.getByText("User deactivated")).toBeVisible();
  await expect(card(page, account.email)).toHaveCount(0);
  await expectSignedIn(buyer, false);

  await page.getByLabel("Show accounts").selectOption("deactivated");
  await expect(card(page, account.email)).toContainText("Deactivated");
  await expectFits(page);
  await card(page, account.email).getByRole("button", { name: "Reactivate" }).click();
  await page.getByLabel(/^Reason/).fill("The owner changed their mind");
  await page.getByRole("button", { name: "Reactivate this account" }).click();
  await expect(page.getByText("Account reactivated")).toBeVisible();
  await page.getByLabel("Show accounts").selectOption("active");
  await card(page, account.email).getByRole("button", { name: "History" }).click();
  await expect(page.getByRole("dialog")).toContainText("Requested by the owner");
  await expect(page.getByRole("dialog")).toContainText("The owner changed their mind");
  await expectSignedIn(buyer, false); // reactivation brings back no session
  await logIn(buyer, account);
  await expectSignedIn(buyer, true);
});

test("an artist edits and cancels an event, and ticket holders keep their history", async ({ page, otherBrowser, newEvent, newAccount }) => {
  const event = await newEvent();
  const [buyer, holder] = [await otherBrowser(), await otherBrowser()];
  await logIn(buyer, await newAccount());
  await reserve(buyer, event, 2);
  await expect(buyer.getByText("Reservation created")).toBeVisible();
  await buy(buyer, event.title);
  await logIn(holder, await newAccount());
  await reserve(holder, event, 1);
  await expect(holder.getByText("Reservation created")).toBeVisible();

  await logIn(page, event.artist);
  await page.goto("/artist");
  const mine = page.getByRole("article", { name: event.title });
  await expect(mine).toContainText("2 sold · 1 reserved · 2 of 5 available");
  await expectFits(page);
  await mine.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByRole("dialog")).toContainText("can't be changed");
  await page.getByLabel("Description").fill("Now with a string quartet");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Event updated")).toBeVisible();
  await buyer.goto(`/events/${event.id}`);
  await expect(buyer.getByText("Now with a string quartet")).toBeVisible();

  await mine.getByRole("button", { name: "Cancel event" }).click();
  await expect(page.getByRole("dialog")).toContainText("2 sold and 1 reserved");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await mine.getByRole("button", { name: "Cancel event" }).click();
  await page.getByRole("button", { name: "Cancel this event" }).click();
  await expect(page.getByRole("dialog")).toBeVisible(); // a reason is required
  await page.getByLabel(/^Reason/).fill("The singer is ill");
  await expectFits(page);
  await page.getByRole("button", { name: "Cancel this event" }).click();
  await expect(mine).toContainText("Cancelled by you");
  await expect(mine).toContainText("2 refunded (simulated)");
  await expect(mine.getByRole("button")).toHaveCount(0);

  await buyer.goto("/tickets");
  await expect(card(buyer, event.title)).toHaveCount(2);
  await expect(card(buyer, event.title).first()).toContainText("The event was cancelled: The singer is ill");
  await expect(card(buyer, event.title).first()).toContainText("no money moved");
  await expectFits(buyer);
  await holder.goto("/reservations");
  await expect(card(holder, event.title)).toContainText("CANCELLED");
  await expect(card(holder, event.title).getByRole("button")).toHaveCount(0);
  await buyer.goto(`/events/${event.id}`);
  await expect(buyer.getByText("This event was cancelled.")).toBeVisible();
  await expect(buyer.getByRole("button", { name: "Reserve tickets" })).toHaveCount(0);
});

test("a reservation or purchase whose reply is lost is found again instead of repeated", async ({ page, newEvent, newAccount }) => {
  const event = await newEvent();
  await logIn(page, await newAccount());
  // The server handles the request, but the browser never hears about it.
  const loseReply = (address: string) => page.route(address, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await loseReply("**/api/reservations");
  await reserve(page, event, 2);
  await expect(page.getByText(/You are holding 2 tickets for this event until \d/)).toBeVisible();
  await expect(page.getByText("3 of 5 tickets available")).toBeVisible();
  await page.getByRole("button", { name: "Reserve tickets" }).click();
  await expect(page.getByText(/You are holding 2 tickets/)).toBeVisible();
  await expectFits(page);
  await page.getByRole("link", { name: "Go to My reservations" }).click();

  await loseReply("**/api/tickets/purchase/*");
  await card(page, event.title).getByRole("button", { name: "Purchase now" }).click();
  await page.getByRole("button", { name: "Confirm purchase" }).click();
  await expect(page.getByText("Purchase confirmed")).toBeVisible();
  await expect(card(page, event.title).getByText("CONVERTED")).toBeVisible();
  await expect(card(page, event.title)).toHaveCount(1);
  await page.goto("/tickets");
  await expect(card(page, event.title)).toHaveCount(2);
});
