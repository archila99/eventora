import type { Page } from "@playwright/test";
import { expect, expectFits, logIn, test } from "./fixtures";

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const venueField = (page: Page) => page.getByRole("combobox", { name: "Venue" });
const publish = (page: Page) => page.getByRole("button", { name: "Publish event" });

/** Two venues and two time slots of this test's own. */
async function places(admin: Page, account: { email: string; password: string }, baseURL: string) {
  await logIn(admin, account);
  const mark = crypto.randomUUID().slice(0, 8);
  const add = async (path: string, data: object) => {
    const reply = await admin.request.post(path, { data, headers: { origin: baseURL } });
    expect(reply.status()).toBe(201);
    return (await reply.json()) as { id: string };
  };
  const large = await add("/api/locations", { name: `Large hall ${mark}`, maxCapacity: 1200 });
  const small = await add("/api/locations", { name: `Small room ${mark}`, maxCapacity: 20 });
  const afternoon = await add("/api/time-slots", { name: `Afternoon ${mark}`, startTime: "14:00", endTime: "16:00" });
  const evening = await add("/api/time-slots", { name: `Evening ${mark}`, startTime: "20:00", endTime: "22:00" });
  return { mark, large, small, afternoon, evening };
}

async function fillIn(page: Page, mark: string, title: string) {
  await page.goto("/artist/events/new");
  await page.getByLabel("Event title").fill(title);
  await venueField(page).fill(`large ${mark}`);
  await page.getByRole("option", { name: `Large hall ${mark}` }).click();
  await page.getByLabel("Event date").fill(day(40));
  await page.getByLabel("Start time").selectOption({ label: `20:00–22:00 · Evening ${mark}` });
  await page.getByLabel("Ticket capacity").fill("300");
  await page.getByRole("button", { name: "Choose an image" }).click();
  await page.getByRole("button", { name: "Image 2" }).click();
}

test("the venue is searched with the keyboard, and only a chosen one counts", async ({ page, otherBrowser, newAccount, baseURL }) => {
  const { mark } = await places(await otherBrowser(), await newAccount("ADMIN"), baseURL!);
  await logIn(page, await newAccount("ARTIST"));
  await page.goto("/artist/events/new");
  await expect(page.getByRole("heading", { name: "Create an event" })).toBeVisible();
  await expectFits(page);
  const venue = venueField(page);
  const options = page.getByRole("option", { name: mark });
  await venue.fill(mark.toUpperCase());
  await expect(options).toHaveCount(2);
  await expectFits(page);
  await page.keyboard.press("Escape");
  await expect(options).toHaveCount(0);
  await expect(venue).toHaveValue(mark.toUpperCase());

  // Text alone is not a venue.
  await publish(page).click();
  await expect(page.getByText("Choose a venue from the list. Typing its name is not enough.")).toBeVisible();
  await expect(page.getByText("Enter a title for your event")).toBeVisible();
  await expect(page.getByLabel("Event title")).toBeFocused();
  await expect(page.getByLabel("Event title")).toHaveAttribute("aria-invalid", "true");
  await expectFits(page);

  await venue.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(venue).toHaveAttribute("aria-activedescendant", /option-0$/);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(venue).toHaveValue(`Small room ${mark}`);
  await expect(options).toHaveCount(0);
  await expect(page.getByText("Up to 20 people")).toBeVisible();
  await expect(page).toHaveURL(/\/artist\/events\/new$/);

  await venue.fill("no such venue");
  await expect(page.getByText("No venue matches “no such venue”.", { exact: false })).toBeVisible();
  await expect(page.getByText("Up to 20 people")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear venue" }).click();
  await expect(venue).toHaveValue("");
  await expect(venue).toBeFocused();
});

test("the form says so when there are no venues or no time slots", async ({ page, otherBrowser, newAccount, baseURL }) => {
  const { mark } = await places(await otherBrowser(), await newAccount("ADMIN"), baseURL!);
  await logIn(page, await newAccount("ARTIST"));
  await page.route("**/api/locations", (route) => route.fulfill({ json: [] }));
  await page.goto("/artist/events/new");
  await expect(page.getByText("Eventora has no venues yet", { exact: false })).toBeVisible();
  await expect(page.getByText("Times can be chosen once Eventora has a venue.")).toBeVisible();
  await venueField(page).click();
  await expect(page.getByText("There are no venues to choose from.")).toBeVisible();
  await expectFits(page);

  await page.unroute("**/api/locations");
  await page.route("**/api/time-slots/available**", (route) => route.fulfill({ json: [] }));
  await page.reload();
  await venueField(page).fill(`large ${mark}`);
  await page.getByRole("option", { name: `Large hall ${mark}` }).click();
  await page.getByLabel("Event date").fill(day(40));
  await expect(page.getByText("Eventora has no time slots yet.", { exact: false })).toBeVisible();
});

test("times follow the venue and date, capacity follows the venue, and a valid event is published once", async ({ page, otherBrowser, newAccount, baseURL }) => {
  const admin = await otherBrowser();
  const { mark, large, evening } = await places(admin, await newAccount("ADMIN"), baseURL!);
  const rival = await otherBrowser();
  await logIn(rival, await newAccount("ARTIST"));
  const taken = await rival.request.post("/api/events", { headers: { origin: baseURL! }, data: { locationId: large.id, timeSlotId: evening.id, date: day(41), capacity: 10, imageUrl: "/images/city-1.jpg" } });
  expect(taken.status()).toBe(201);

  await logIn(page, await newAccount("ARTIST"));
  await fillIn(page, mark, `Gala ${mark}`);
  const time = page.getByLabel("Start time");
  await page.getByLabel("Event date").fill(day(41));
  await expect(page.getByText("The time you chose is not available at this venue on this date.")).toBeVisible();
  await expect(time).toHaveValue("");
  await expect(time.getByRole("option", { name: `20:00–22:00 · Evening ${mark} (The venue is taken)` })).toBeDisabled();
  await page.getByLabel("Event date").fill(day(500));
  await expect(page.getByText("No time is available at this venue on this date.")).toBeVisible();
  await page.getByLabel("Event date").fill(day(42));
  await time.selectOption(evening.id);

  const capacity = page.getByLabel("Ticket capacity");
  const submit = publish(page);
  for (const [value, message] of [["0", "Enter a whole number"], ["-5", "Enter a whole number"], ["2.5", "Enter a whole number"], ["", "Enter a whole number"], ["1201", `Large hall ${mark} holds at most 1,200`]]) {
    await capacity.fill(value);
    await submit.click();
    await expect(page.getByText(message)).toBeVisible();
    await expect(capacity).toBeFocused();
  }
  await capacity.fill("1200");
  await expect(page.getByRole("img", { name: "Chosen event image" })).toHaveAttribute("src", "/images/city-2.jpg");
  await page.getByLabel("Event description").fill("First line\nSecond line");
  await expectFits(page);

  let requests = 0;
  await page.route("**/api/events", async (route) => {
    if (route.request().method() === "POST") { requests++; await new Promise((r) => setTimeout(r, 300)); }
    await route.continue();
  });
  await submit.dblclick();
  await expect(page.getByRole("article", { name: `Gala ${mark}` })).toHaveCount(1);
  expect(requests).toBe(1);
  await expect(page).toHaveURL(/\/artist\/events$/);
  await expect(page.getByText("Event published.")).toBeVisible();
  await page.getByRole("link", { name: `See Gala ${mark} as visitors do` }).click();
  await expect(page.getByText("1200 of 1200 tickets available")).toBeVisible();
  await page.goto("/artist/events");
  await expect(page.getByText("Event published.")).toHaveCount(0);
});

test("when the server refuses or can't be reached, everything typed stays", async ({ page, otherBrowser, newAccount, baseURL }) => {
  const { mark, large, evening } = await places(await otherBrowser(), await newAccount("ADMIN"), baseURL!);
  await logIn(page, await newAccount("ARTIST"));
  await fillIn(page, mark, `Late ${mark}`);
  // Another artist is faster.
  const rival = await otherBrowser();
  await logIn(rival, await newAccount("ARTIST"));
  await rival.request.post("/api/events", { headers: { origin: baseURL! }, data: { locationId: large.id, timeSlotId: evening.id, date: day(40), capacity: 10, imageUrl: "/images/city-1.jpg" } });
  await publish(page).click();
  await expect(page.getByText("This location is already taken at that time. Choose another date or time slot.")).toBeVisible();
  const time = page.getByLabel("Start time");
  await expect(time).toBeFocused();
  await expect(time.getByRole("option", { name: `Evening ${mark} (The venue is taken)` })).toBeDisabled();
  await expect(page.getByLabel("Event title")).toHaveValue(`Late ${mark}`);
  await expect(venueField(page)).toHaveValue(`Large hall ${mark}`);
  await expect(page.getByLabel("Ticket capacity")).toHaveValue("300");

  await time.selectOption({ label: `14:00–16:00 · Afternoon ${mark}` });
  await page.route("**/api/events", (route) => route.abort(), { times: 1 });
  await publish(page).click();
  await expect(page.getByRole("alert")).toContainText("could not confirm that your event was published");
  await expect(time).toHaveValue(/.+/);
  await publish(page).click();
  await expect(page.getByText("Event published.")).toBeVisible();
});

test("editing offers the same fields for text and image, and nothing that is fixed", async ({ page, newEvent }) => {
  const event = await newEvent();
  await logIn(page, event.artist);
  await page.goto("/artist/events");
  await page.getByRole("article", { name: event.title }).getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("The venue, date, time and capacity can't be changed");
  await expect(dialog.getByLabel(/Venue|date|Start time|capacity/i)).toHaveCount(0);
  await dialog.getByLabel("Event title").fill("  ");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog.getByText("Enter a title for your event")).toBeVisible();
  await expect(dialog.getByLabel("Event title")).toBeFocused();
  await dialog.getByLabel("Event title").fill(`${event.title} revised`);
  await dialog.getByRole("button", { name: /image/ }).first().click();
  await dialog.getByRole("button", { name: "Image 3" }).click();
  await expect(dialog.getByRole("img", { name: "Chosen event image" })).toHaveAttribute("src", "/images/city-3.jpg");
  await expectFits(page);
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Event updated")).toBeVisible();
  await expect(page.getByRole("article", { name: `${event.title} revised` })).toBeVisible();
});

test("an artist uploads a photo, sees it before publishing, and visitors see it with the event", async ({ page, otherBrowser, newAccount, baseURL }) => {
  const { mark } = await places(await otherBrowser(), await newAccount("ADMIN"), baseURL!);
  await logIn(page, await newAccount("ARTIST"));
  await fillIn(page, mark, `Photo ${mark}`);
  const file = page.locator('input[type="file"]');
  await file.setInputFiles({ name: "notes.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a picture") });
  await expect(page.getByText("This file can't be read as a photo.", { exact: false })).toBeVisible();

  await file.setInputFiles("frontend/public/images/city-3.webp");
  const chosen = page.getByRole("img", { name: "Chosen event image" });
  await expect(chosen).toHaveAttribute("src", /^data:image\/jpeg/);
  await expect.poll(() => chosen.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expectFits(page);
  await publish(page).click();
  await expect(page).not.toHaveURL(/\/new$/);

  const visitor = await otherBrowser();
  const { items } = (await (await visitor.request.get(`/api/events?search=${mark}`)).json()) as { items: { id: string }[] };
  await visitor.goto(`/events/${items[0].id}`);
  const shown = visitor.locator(`img[src*="/api/events/${items[0].id}/image"]`).first();
  await expect.poll(() => shown.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});
