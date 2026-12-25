import { defineConfig } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL;
if (!baseURL) throw new Error("Run these with `npm run test:browser`, which prepares an isolated database.");

export default defineConfig({
  testDir: ".",
  outputDir: "./test-results",
  timeout: 30_000,
  workers: 3,
  fullyParallel: true,
  forbidOnly: true,
  reporter: "list",
  use: { baseURL, screenshot: "only-on-failure" },
  projects: [
    // The installed Chrome, so no browser is downloaded.
    { name: "desktop", use: { channel: "chrome", viewport: { width: 1280, height: 800 } } },
    { name: "phone", use: { channel: "chrome", viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true } },
    // These need `npx playwright install firefox webkit` first. See docs/TESTING.md.
    ...(process.env.OTHER_BROWSERS === "1" ? [
      { name: "firefox", use: { browserName: "firefox" as const, viewport: { width: 1280, height: 800 } } },
      { name: "webkit", use: { browserName: "webkit" as const, viewport: { width: 1280, height: 800 } } },
      { name: "webkit phone", use: { browserName: "webkit" as const, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    ] : []),
  ],
  webServer: {
    command: "node --import tsx tests/browserServer.ts",
    cwd: "../backend",
    url: `${baseURL}/health`,
    reuseExistingServer: false,
  },
});
