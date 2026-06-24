import { test, expect } from "@playwright/test";
import { goToStart, mockAuth, setPref, PREFS_KEY } from "./helpers";

test.describe("Matchmaking Page", () => {
  test("matchmaking page renders flame emoji", async ({ page }) => {
    await mockAuth(page);
    await page.addInitScript((key) => {
      localStorage.setItem(key, JSON.stringify({
        themeMode: "dark", soundEnabled: true, showReadReceipts: true,
        randomChatAvailable: true, onboardingCompleted: true,
      }));
    }, PREFS_KEY);
    await page.goto("/match");
    await expect(page.locator("text=🔥").first()).toBeVisible({ timeout: 8000 });
  });

  test("matchmaking idle state shows Back button", async ({ page }) => {
    await mockAuth(page);
    await page.addInitScript((key) => {
      localStorage.setItem(key, JSON.stringify({
        themeMode: "dark", soundEnabled: true, showReadReceipts: true,
        randomChatAvailable: true, onboardingCompleted: true,
      }));
    }, PREFS_KEY);
    await page.goto("/match");
    // In idle state (no WebSocket → no queue join), "Back" button shows; "Cancel" is only for waiting/joining phase
    await expect(page.getByRole("button", { name: "Back" })).toBeVisible({ timeout: 8000 });
  });

  test("Back button navigates to /", async ({ page }) => {
    await mockAuth(page);
    await page.addInitScript((key) => {
      localStorage.setItem(key, JSON.stringify({
        themeMode: "dark", soundEnabled: true, showReadReceipts: true,
        randomChatAvailable: true, onboardingCompleted: true,
      }));
    }, PREFS_KEY);
    await page.goto("/match");
    await page.waitForSelector("text=🔥", { timeout: 8000 });
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page).toHaveURL("/", { timeout: 5000 });
  });

  test("meet a stranger goes to /match when random chat enabled", async ({ page }) => {
    await goToStart(page);
    await setPref(page, "randomChatAvailable", true);
    await page.goto("/start");
    await page.waitForSelector("text=Start new chat", { timeout: 10_000 });
    await page.locator("button", { hasText: "Meet a stranger" }).click();
    await expect(page).toHaveURL("/match", { timeout: 5000 });
  });
});
