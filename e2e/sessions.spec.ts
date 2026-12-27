import { expect, expectFits, expectSignedIn, logIn, logOut, test } from "./fixtures";

test("logging in and out reaches every open tab, but not other browsers", async ({ page, context, otherBrowser, newAccount }) => {
  const account = await newAccount();
  const [second, third] = [await context.newPage(), await context.newPage()];
  const other = await otherBrowser();
  await logIn(other, account);
  for (const tab of [second, third]) await tab.goto("/login");

  await logIn(page, account);
  expect(await page.evaluate(() => document.cookie)).toBe("");
  // Over HTTPS in production it is also Secure and has the __Host- prefix; see http.test.ts.
  expect(await context.cookies()).toMatchObject([{ name: "eventora_session", httpOnly: true, sameSite: "Lax", path: "/" }]);
  expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual(["auth-changed"]);
  await Promise.all([page, second, third].map((tab) => expectSignedIn(tab, true)));

  await logOut(page);
  for (const tab of [second, third]) await expect(tab).toHaveURL(/\/login$/); // without reloading
  await expectSignedIn(page, false);
  await expectSignedIn(other, true);
});

test("the session list can end one session or all of them", async ({ page, otherBrowser, newAccount }) => {
  const account = await newAccount();
  const other = await otherBrowser();
  await logIn(other, account);
  await logIn(page, account);
  await expectSignedIn(page, true);
  await expect(page.getByText("(this browser)")).toBeVisible();
  await expectFits(page);
  const end = page.getByRole("listitem").getByRole("button", { name: /^Log out/ });
  await expect(end).toHaveCount(1);
  await end.click();
  await expect(end).toHaveCount(0);
  await expectSignedIn(other, false);

  await logIn(other, account);
  await page.getByRole("button", { name: "Log out everywhere" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Log out everywhere" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expectSignedIn(other, false);
});

test("a failed logout is reported, and pages are limited by role", async ({ page, newAccount }) => {
  await logIn(page, await newAccount());
  await page.goto("/admin");
  await expect(page).toHaveURL("/");
  await page.route("**/api/auth/logout", (route) => route.abort());
  await logOut(page);
  await expect(page.getByRole("alert")).toContainText("Could not log out");
  await expectSignedIn(page, true);
});

test("the theme is saved only once somebody chooses one, and then kept", async ({ page }) => {
  const saved = () => page.evaluate(() => localStorage.getItem("theme"));
  for (const path of ["/", "/login", "/privacy", "/"]) { await page.goto(path); await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); }
  expect(await saved()).toBeNull();
  await page.getByRole("button", { name: /^(Day|Night) mode$/ }).click();
  expect(await saved()).toBe("dark");
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("button", { name: /^(Day|Night) mode$/ }).click();
  expect(await saved()).toBe("light");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});

test("the account page says how to close an account or ask for data, except to administrators", async ({ page, otherBrowser, newAccount }) => {
  await logIn(page, await newAccount());
  await page.goto("/account");
  const section = page.getByRole("region", { name: "Your data and closing your account" });
  await expect(section.getByRole("link", { name: "privacy@eventora.test" })).toHaveAttribute("href", "mailto:privacy@eventora.test");
  await expect(section).toContainText("After 30 days");
  const admin = await otherBrowser();
  await logIn(admin, await newAccount("ADMIN"));
  await admin.goto("/account");
  await expect(admin.getByRole("region", { name: "Change password" })).toBeVisible();
  await expect(admin.getByRole("region", { name: "Your data and closing your account" })).toHaveCount(0);
});
