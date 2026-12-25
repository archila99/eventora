import { expect, expectFits, expectSignedIn, logIn, test } from "./fixtures";

const replacement = "Marble-otter-17-cello";

test("a reset link works once and signs out every device", async ({ page, otherBrowser, newAccount, emailTo }) => {
  const account = await newAccount();
  const other = await otherBrowser();
  await logIn(other, account);

  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { name: "Forgot password" })).toBeVisible(); // the login page has an email field too
  await page.getByLabel("Email").fill(account.email);
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
  const link = (await emailTo(account.email, "passwordReset")).url!;

  await page.goto(link);
  await expect(page).toHaveURL("/reset-password"); // the token has left the address bar
  await page.getByLabel("New password", { exact: true }).fill(replacement);
  await page.getByLabel("Repeat new password").fill("something else");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByRole("alert")).toContainText("passwords are different");
  await expectFits(page);
  await page.getByLabel("Repeat new password").fill(replacement);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("Password changed")).toBeVisible();
  await expectSignedIn(other, false);

  await page.goto("/reset-password");
  await expect(page.getByText("needs the complete link")).toBeVisible();
  // Opening the link again in the same tab changes only the hash, which does not reload the page.
  await page.goto(link);
  await page.getByLabel("New password", { exact: true }).fill("Copper-heron-88-banjo");
  await page.getByLabel("Repeat new password").fill("Copper-heron-88-banjo");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByRole("alert")).toContainText("already used");
  await logIn(page, { ...account, password: replacement });
});

test("changing the password keeps this browser signed in and ends the others", async ({ page, otherBrowser, newAccount }) => {
  const account = await newAccount();
  const other = await otherBrowser();
  await logIn(other, account);
  await logIn(page, account);
  await expectSignedIn(page, true);

  await page.getByLabel("Current password").fill("wrong");
  await page.getByLabel("New password", { exact: true }).fill(replacement);
  await page.getByLabel("Repeat new password").fill(replacement);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("alert")).toContainText("current password is wrong");
  await page.getByLabel("Current password").fill(account.password);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("status")).toContainText("Password changed");
  await expectSignedIn(page, true);
  await expectSignedIn(other, false);
});
