import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results",
  fullyParallel: false,
  // A stray .only must never quietly skip the rest, locally or in CI.
  forbidOnly: true,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: {
    // Default is the local preview (dist-e2e on :4175). 4174 is production:
    // set E2E_BASE_URL explicitly to test it.
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:4175",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "off",
    // WebKit's service worker answers fetches before page.route sees them, so mocked specs
    // reached the real API there. No spec tests the worker itself.
    serviceWorkers: "block",
  },
  projects: [
    {
      name: "chromium",
      // Clipboard permissions are Chromium-only; WebKit rejects them when the context opens.
      use: { ...devices["Desktop Chrome"], permissions: ["clipboard-read", "clipboard-write"] },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "mobile-chrome",
      use: { ...devices["Pixel 5"], permissions: ["clipboard-read", "clipboard-write"] },
    },
    {
      name: "mobile-safari",
      use: { ...devices["iPhone 13"] },
    },
  ],
});
