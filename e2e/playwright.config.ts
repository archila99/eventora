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
  // Uses the installed Chrome, so no browser is downloaded.
  use: { baseURL, channel: "chrome", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
    { name: "phone", use: { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true } },
  ],
  webServer: {
    command: "node --import tsx tests/browserServer.ts",
    cwd: "../backend",
    url: `${baseURL}/health`,
    reuseExistingServer: false,
  },
});
