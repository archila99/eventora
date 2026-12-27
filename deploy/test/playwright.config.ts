import { defineConfig } from "@playwright/test";

/** Started by acceptance.sh. The browser uses the real address, which leads to the test's own Nginx and never to the internet. */
export default defineConfig({
  testDir: ".",
  outputDir: `../../e2e/test-results/acceptance-${process.env.EVENTORA_VERSION}`,
  timeout: 45_000,
  workers: 1,
  forbidOnly: true,
  reporter: "list",
  use: {
    baseURL: "https://eventora.alibekkerimov.dev",
    channel: "chrome",
    ignoreHTTPSErrors: true,
    launchOptions: { args: [`--host-resolver-rules=MAP eventora.alibekkerimov.dev:443 127.0.0.1:${process.env.ACCEPTANCE_HTTPS_PORT}, MAP * ~NOTFOUND`] },
  },
});
