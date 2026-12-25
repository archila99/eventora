import { expect, logIn, test } from "./fixtures";

/** Where each address leads a visitor, a customer, an artist and an administrator. */
const DESTINATIONS: Array<[path: string, visitor: string, customer: string, artist: string, admin: string]> = [
  ["/dashboard", "/login", "/", "/artist", "/admin"],
  ["/reservations", "/login", "/reservations", "/", "/"],
  ["/tickets", "/login", "/tickets", "/", "/"],
  ["/artist", "/login", "/", "/artist", "/"],
  ["/admin", "/login", "/", "/", "/admin"],
  ["/account", "/login", "/account", "/account", "/account"],
  ["/no/such/page?x=1", "/", "/", "/", "/"],
  ["/?date=2027-01-01", "/?date=2027-01-01", "/?date=2027-01-01", "/?date=2027-01-01", "/?date=2027-01-01"],
];

test("every address opened directly leads each kind of person to the right page", async ({ page, otherBrowser, newAccount }) => {
  const check = async (tab: typeof page, column: 1 | 2 | 3 | 4) => {
    for (const row of DESTINATIONS) {
      await tab.goto(row[0]);
      await expect(tab, `${row[0]} for person ${column}`).toHaveURL(row[column]);
      await expect(tab.getByRole("heading", { level: 1 })).toBeVisible();
    }
  };
  await Promise.all([check(page, 1), ...(["USER", "ARTIST", "ADMIN"] as const).map(async (role, i) => {
    const tab = await otherBrowser();
    await logIn(tab, await newAccount(role));
    await check(tab, (i + 2) as 2 | 3 | 4);
  })]);
  for (const path of ["/login", "/register", "/forgot-password", "/reset-password"]) {
    await page.goto(path);
    await expect(page).toHaveURL(path);
  }
});

test("back and forward move between pages without reloading, and never into a page after logging out", async ({ page, newAccount, newEvent }) => {
  const event = await newEvent();
  await logIn(page, await newAccount());
  await page.goto("/");
  await page.evaluate(() => { (window as { sameDocument?: boolean }).sameDocument = true; });
  await page.locator(`a[href="/events/${event.id}"]`).click();
  await expect(page.getByRole("heading", { name: event.title })).toBeVisible();
  await page.getByRole("link", { name: "← Events" }).click();
  await expect(page).toHaveURL("/");
  await page.goBack();
  await expect(page.getByRole("heading", { name: event.title })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL("/");
  expect(await page.evaluate(() => (window as { sameDocument?: boolean }).sameDocument)).toBe(true);

  await page.goto("/tickets");
  await expect(page.getByRole("heading", { name: "My tickets" })).toBeVisible();
  // The session ends elsewhere, so the next request is refused.
  await page.context().clearCookies();
  await page.goto("/account");
  await expect(page).toHaveURL("/login");
  await page.goBack();
  await expect(page).toHaveURL("/login");
});
