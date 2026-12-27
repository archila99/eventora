import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { blockTurnstile } from "./bot-check";
import { confirm, expect, expectFits, test } from "./fixtures";

const newAddress = () => `browser_${crypto.randomUUID()}@example.invalid`;
const bot = (page: Page, work: (b: any) => unknown) => page.evaluate(`(${work})(window.botTest)`);
async function fill(page: Page, email = newAddress()) {
  await page.getByLabel("Name").fill("New Person");
  await page.getByLabel("Email").fill(email);
  await page.locator("input[type=password]").fill("Quartz-lemur-42-violin");
  await confirm(page);
  return email;
}
const accessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
};

test("the form waits for the check, recovers when it expires, and says what is happening", async ({ page }) => {
  await page.addInitScript(() => { (window as any).botHold = true; });
  await page.goto("/register");
  const register = page.getByRole("button", { name: "Register" });
  const status = page.getByRole("group", { name: "Security check" }).getByRole("status");
  await expect(status).toHaveText(/Checking that you are a person/);
  await fill(page);
  await expect(register).toBeDisabled();
  await page.getByLabel("Email").press("Enter"); // the keyboard can't get around the button either
  await expect(page.getByText("Check your email")).toHaveCount(0);
  await expectFits(page);
  await accessible(page);

  await bot(page, (b) => b.pass());
  await expect(status).toHaveText("Security check passed.");
  await expect(register).toBeEnabled();
  await bot(page, (b) => b.options["expired-callback"]());
  await expect(status).toHaveText(/expired/);
  await expect(register).toBeDisabled();
  await bot(page, (b) => b.pass());
  await register.click();
  await expect(page.getByText("Check your email")).toBeVisible();
});

test("a refused attempt keeps what was typed and gets a new token", async ({ page }) => {
  await page.addInitScript(() => { (window as any).botHold = true; });
  await page.goto("/register");
  const email = await fill(page);
  await expect.poll(() => bot(page, (b) => b?.rendered)).toBe(1);
  await bot(page, (b) => b.options.callback("bad|register|127.0.0.1|x"));
  await page.getByRole("button", { name: "Register" }).click();
  await expect(page.getByRole("alert")).toContainText("security check was not completed");
  await expect(page.getByLabel("Name")).toHaveValue("New Person");
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await expect(page.locator("input[type=password]")).toHaveValue("Quartz-lemur-42-violin");
  await expect(page.getByRole("button", { name: "Register" })).toBeDisabled(); // the old token is gone
  await bot(page, (b) => b.pass());
  await page.getByRole("button", { name: "Register" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
});

test("when Cloudflare can't be reached the page says so, and a second try works", async ({ page }) => {
  const unblock = await blockTurnstile(page);
  await page.goto("/register");
  const email = await fill(page);
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("security check didn't work");
  await expect(page.getByRole("button", { name: "Register" })).toBeDisabled();
  await expectFits(page);
  await accessible(page);
  await unblock();
  await page.getByRole("button", { name: "Try the check again" }).press("Enter");
  await expect(alert).toHaveCount(0);
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await page.getByRole("button", { name: "Register" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
});

test("the widget follows the theme and the width, and Cloudflare is contacted only where it is needed", async ({ page, newAccount }) => {
  const asked: string[] = [];
  page.on("request", (r) => { if (r.url().includes("cloudflare")) asked.push(new URL(page.url()).pathname); });
  await page.addInitScript(() => localStorage.setItem("theme", "dark"));
  for (const path of ["/", "/login", "/privacy", "/reset-password"]) { await page.goto(path); await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); }
  expect(asked).toEqual([]);
  await page.goto("/forgot-password");
  await expect.poll(() => bot(page, (b) => b?.options?.theme)).toBe("dark");
  expect(await bot(page, (b) => b.options.size)).toBe(page.viewportSize()!.width < 332 ? "compact" : "flexible");
  expect(await bot(page, (b) => b.options.action)).toBe("password_reset");
  await page.getByLabel("Email").fill((await newAccount()).email);
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
  // Another request needs, and gets, another token.
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
});

test("the privacy notice and the terms are one click away on every page, lead to each other and name a contact", async ({ page }) => {
  for (const path of ["/", "/register"]) for (const name of ["Privacy notice", "Terms of use"]) {
    await page.goto(path);
    await page.getByRole("link", { name, exact: true }).last().click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(page).toHaveTitle(`${name} · Eventora`);
    await expect(page.getByRole("link", { name: "privacy@eventora.test" })).toHaveAttribute("href", "mailto:privacy@eventora.test");
  }
  await page.getByRole("article").getByRole("link", { name: "privacy notice" }).click();
  await expect(page.getByText("Alibek Kerimov in the United Kingdom, who is the data controller")).toBeVisible();
  await page.getByRole("article").getByRole("link", { name: "terms of use" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Terms of use" })).toBeVisible();
});
