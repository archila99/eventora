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
  expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual(["auth-changed", "theme"]);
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
