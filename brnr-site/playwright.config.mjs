import { defineConfig, devices } from "@playwright/test";

// The site served by `wrangler dev`, as production serves it: static assets only, with
// _headers, _redirects and the 404 page (wrangler.jsonc). Build first (npm run build).
const PORT = 8811;

export default defineConfig({
  testDir: "./tests",
  outputDir: "./test-results",
  forbidOnly: true,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "retain-on-failure" },
  webServer: {
    command: `npx -y wrangler@4.130.0 dev --port ${PORT} --ip 127.0.0.1 --inspector-port 9811 --log-level warn`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { WRANGLER_SEND_METRICS: "false" },
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    // Fragments across a redirect, in the other two engines.
    { name: "webkit", use: { ...devices["Desktop Safari"] }, grep: /@engines/ },
    { name: "firefox", use: { ...devices["Desktop Firefox"] }, grep: /@engines/ },
  ],
});
