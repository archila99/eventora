import type { Page } from "@playwright/test";
import { expect, expectFits, expectSignedIn, test } from "./fixtures";

const newAddress = () => `browser_${crypto.randomUUID()}@example.invalid`;

async function signUp(page: Page, email: string) {
  await page.goto("/register");
  await page.locator("input[autocomplete=name]").fill("New Person");
  await page.locator("input[type=email]").fill(email);
  await page.locator("input[type=password]").fill("Quartz-lemur-42-violin");
  await expectFits(page);
  await page.getByRole("button", { name: "Register" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
}

test("signing up survives a reload, the back button and a wrong code", async ({ page, context, emailTo }) => {
  const email = newAddress();
  await signUp(page, email);
  const { code } = await emailTo(email, "verificationCode");
  expect(await page.content()).not.toContain(code);
  await expectFits(page);

  await page.reload();
  await expect(page.getByText(email)).toBeVisible();
  await page.goto("/login");
  await page.goBack();
  await expect(page.getByText(email)).toBeVisible();
  const secondTab = await context.newPage();
  await secondTab.goto("/register");
  await expect(secondTab.getByText(email)).toBeVisible();

  const input = page.getByLabel("Verification code");
  await expect(input).toHaveAttribute("inputmode", "numeric");
  await expect(input).toHaveAttribute("autocomplete", "one-time-code");
  await input.fill(code === "111111" ? "222222" : "111111");
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page.getByRole("alert")).toContainText("4 attempts left");

  await input.fill(`${code!.slice(0, 3)} ${code!.slice(3)}`); // as pasted from an email
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL("/");
  await expectSignedIn(page, true);
});

test("signing up with a registered address looks the same, and warns its owner", async ({ page, newAccount, emailTo }) => {
  const { email } = await newAccount();
  await signUp(page, email);
  await emailTo(email, "existingAccount");
  await page.getByRole("button", { name: "Start again" }).click();
  await expect(page.getByText("Create account")).toBeVisible();
});
