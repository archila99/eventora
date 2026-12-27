import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import { fakeTurnstile } from "./bot-check";

export { expect };
type Account = { email: string; password: string };
type Email = { template: string; data: { code?: string; url?: string } };

/** Fails the test on script errors and on anything the content security policy blocks. */
async function watch(context: BrowserContext, problems: string[]) {
  await fakeTurnstile(context);
  context.on("page", (page) => {
    page.on("pageerror", (error) => problems.push(error.message));
    // Chrome and api.ts also log refused requests, such as a wrong password. Each test checks those itself.
    // Firefox reports a font whose download it cancelled because the page was left (NS_BINDING_ABORTED).
    page.on("console", (m) => { if (m.type() === "error" && !/^(Failed to load resource|API \d{3} )|downloadable font: download failed.*status=2152398850/.test(m.text())) problems.push(m.text()); });
  });
}

export const test = base.extend<{
  problems: string[];
  /** Another person or device, with its own cookies. */
  otherBrowser: () => Promise<Page>;
  newAccount: (role?: string) => Promise<Account>;
  /** An upcoming event with five tickets, and the account of its artist. */
  newEvent: () => Promise<{ id: string; title: string; artist: Account }>;
  emailTo: (address: string, template: string) => Promise<Email["data"]>;
}>({
  problems: async ({}, use) => {
    const problems: string[] = [];
    await use(problems);
    expect(problems).toEqual([]);
  },
  context: async ({ context, problems }, use) => { await watch(context, problems); await use(context); },
  otherBrowser: async ({ browser, problems, baseURL, viewport, isMobile, hasTouch }, use) => {
    const opened: BrowserContext[] = [];
    await use(async () => {
      const context = await browser.newContext({ baseURL, viewport, isMobile, hasTouch });
      opened.push(context);
      await watch(context, problems);
      return context.newPage();
    });
    for (const context of opened) await context.close();
  },
  newAccount: async ({ request }, use) => use(async (role = "USER") => (await request.get(`/__test/account?role=${role}`)).json()),
  newEvent: async ({ request }, use) => use(async () => (await request.get("/__test/event")).json()),
  emailTo: async ({ request }, use) => use(async (address, template) => {
    let found: Email | undefined;
    await expect.poll(async () => {
      const sent = (await (await request.get("/__test/emails", { params: { to: address } })).json()) as Email[];
      return (found = sent.filter((m) => m.template === template).at(-1));
    }).toBeTruthy();
    return found!.data;
  }),
});

export async function logIn(page: Page, { email, password }: Account) {
  await page.goto("/login");
  await page.locator("input[type=email]").fill(email);
  await page.locator("input[type=password]").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/login/);
  // The first page has loaded too. Leaving sooner would cancel its files, which some browsers report as errors.
  await expect(page.getByRole("heading", { level: 1 }).and(page.getByText(/^(?!Log in$)/))).toBeVisible();
}

const openMenu = (page: Page) =>
  page.viewportSize()!.width < 768 ? page.getByRole("button", { name: "Open menu" }).click() : page.locator("header [aria-haspopup=menu]").click();

export async function logOut(page: Page) {
  await openMenu(page);
  const name = { name: "Log out", exact: true };
  await page.getByRole("menuitem", name).or(page.getByRole("button", name)).click();
}

/** Ticks the two boxes without which nobody can sign up. */
export async function confirm(page: Page) {
  await page.getByRole("checkbox", { name: "I am 18 or over." }).check();
  await page.getByRole("checkbox", { name: /accept the terms of use/ }).check();
}

/** The items of a list, such as reservations or tickets, that contain a text. */
export const card = (page: Page, text: string) => page.getByRole("article").filter({ hasText: text });
/** The rows of an administrator's table, without its heading. */
export const rows = (page: Page, text = "") => page.getByRole("row").filter({ has: page.getByRole("cell"), hasText: text });

/** Opens one of the pages in the side menu, which is folded away on a narrow screen. */
export async function openSection(page: Page, name: string, menu = "Administration") {
  if (page.viewportSize()!.width < 1024) await page.getByRole("button", { name: `${menu} menu` }).click();
  await page.getByRole("navigation", { name: menu, exact: true }).getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** The filters on the home page are folded away on a phone. */
export async function openFilters(page: Page) {
  const button = page.getByRole("button", { name: /^Filters/ });
  if (page.viewportSize()!.width < 640 && (await button.getAttribute("aria-expanded")) === "false") await button.click();
}

/** Opens a page that needs a session, and checks whether there is one. */
export async function expectSignedIn(page: Page, signedIn: boolean) {
  await page.goto("/account");
  if (signedIn) await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
  else await expect(page).toHaveURL(/\/login$/);
}

export async function expectFits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
}
