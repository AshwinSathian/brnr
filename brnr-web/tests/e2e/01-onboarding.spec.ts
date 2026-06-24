import { test, expect } from "@playwright/test";
import { mockAuth, resetPrefs, PREFS_KEY } from "./helpers";

test.describe("Onboarding", () => {
  test("shows onboarding on first visit (no prefs in localStorage)", async ({ page }) => {
    await mockAuth(page);
    // Don't set prefs — default is onboardingCompleted: false
    await page.goto("/");
    await page.waitForSelector("text=Let's go", { timeout: 10_000 });
    // Start page button should NOT be visible
    await expect(page.locator("text=Start new chat")).not.toBeVisible({ timeout: 3000 });
  });

  test("first screen shows 'Let's go →' button", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await expect(page.getByRole("button", { name: /let's go/i })).toBeVisible({ timeout: 8000 });
  });

  test("second screen shows 'Got it →' button", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.getByRole("button", { name: /let's go/i }).click();
    await expect(page.getByRole("button", { name: /got it/i })).toBeVisible({ timeout: 5000 });
  });

  test("third screen shows 'Start chatting →' button", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.getByRole("button", { name: /let's go/i }).click();
    await page.getByRole("button", { name: /got it/i }).click();
    await expect(page.getByRole("button", { name: /start chatting/i })).toBeVisible({ timeout: 5000 });
  });

  test("onboarding screen 2 title is 'How it works'", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.getByRole("button", { name: /let's go/i }).click();
    await expect(page.locator("text=How it works")).toBeVisible({ timeout: 5000 });
  });

  test("onboarding screen 3 title is 'Your identity'", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.getByRole("button", { name: /let's go/i }).click();
    await page.getByRole("button", { name: /got it/i }).click();
    await expect(page.locator("text=Your identity")).toBeVisible({ timeout: 5000 });
  });

  test("completing onboarding navigates to start page", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.getByRole("button", { name: /let's go/i }).click();
    await page.getByRole("button", { name: /got it/i }).click();
    await page.getByRole("button", { name: /start chatting/i }).click();
    await expect(page.locator("text=Start new chat")).toBeVisible({ timeout: 5000 });
  });

  test("onboarding progress dots: 3 dots visible", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.waitForSelector("text=Let's go", { timeout: 10_000 });
    // Progress dots: 3 aria-label buttons ("Go to screen 1/2/3")
    await expect(page.locator('[aria-label="Go to screen 1"]')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('[aria-label="Go to screen 2"]')).toBeVisible();
    await expect(page.locator('[aria-label="Go to screen 3"]')).toBeVisible();
  });

  test("onboarding completion persists to localStorage", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.getByRole("button", { name: /let's go/i }).click();
    await page.getByRole("button", { name: /got it/i }).click();
    await page.getByRole("button", { name: /start chatting/i }).click();
    await expect(page.locator("text=Start new chat")).toBeVisible({ timeout: 5000 });

    // Verify localStorage has onboardingCompleted: true
    const prefs = await page.evaluate((key) => {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    }, PREFS_KEY);
    expect(prefs?.onboardingCompleted).toBe(true);
  });

  test("privacy policy link visible on screen 3", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.getByRole("button", { name: /let's go/i }).click();
    await page.getByRole("button", { name: /got it/i }).click();
    await expect(page.locator("text=Privacy Policy")).toBeVisible({ timeout: 5000 });
  });

  test("BRNR gradient logo visible on screen 1", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.waitForSelector("text=Let's go", { timeout: 10_000 });
    await expect(page.locator(".gradient-text").first()).toBeVisible();
  });
});
