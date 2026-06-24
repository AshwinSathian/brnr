import { test, expect } from "@playwright/test";
import { goToStart, mockAuth, resetPrefs, randomChatId, PREFS_KEY } from "./helpers";

test.describe("Routing & Deep Links", () => {
  test("/start always shows start page", async ({ page }) => {
    await goToStart(page);
    await expect(page.locator("text=Start new chat")).toBeVisible();
  });

  test("/ with onboardingCompleted shows start page", async ({ page }) => {
    await goToStart(page);
    await page.goto("/");
    await expect(page.locator("text=Start new chat")).toBeVisible({ timeout: 10_000 });
  });

  test("/ without prefs shows onboarding (not start page)", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.waitForSelector("text=Let's go", { timeout: 10_000 });
    await expect(page.locator("text=Start new chat")).not.toBeVisible({ timeout: 2000 });
  });

  test("unknown route redirects to /", async ({ page }) => {
    await goToStart(page);
    await page.goto("/completely-unknown-page");
    await page.waitForTimeout(1000);
    await expect(page).toHaveURL("/");
  });

  test("/privacy renders privacy content", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/privacy");
    await expect(page.locator("text=Privacy").first()).toBeVisible({ timeout: 8000 });
  });

  test("?c=<valid 12-char chatId> navigates to /chat/:chatId", async ({ page }) => {
    await goToStart(page);
    const id = randomChatId();
    await page.goto(`/?c=${id}`);
    await expect(page).toHaveURL(`/chat/${id}`, { timeout: 8000 });
  });

  test("?c=<uppercase chatId> normalizes to lowercase in URL", async ({ page }) => {
    await goToStart(page);
    const id = randomChatId();
    await page.goto(`/?c=${id.toUpperCase()}`);
    await expect(page).toHaveURL(`/chat/${id.toLowerCase()}`, { timeout: 8000 });
  });

  test("?c=<too-short code> does not navigate to chat", async ({ page }) => {
    await goToStart(page);
    await page.goto("/?c=tooshort");
    await page.waitForTimeout(1500);
    expect(page.url()).not.toContain("/chat/");
  });

  test("?c=<all-z code> IS valid per regex and navigates to chat", async ({ page }) => {
    await goToStart(page);
    // CHAT_ID_REGEX = /^[a-z0-9]{12}$/ — allows all lowercase alpha, so 'z' is valid
    await page.goto("/?c=zzzzzzzzzzzz");
    await page.waitForTimeout(1500);
    // Valid format → should navigate to chat (chat may not exist, but URL changes)
    expect(page.url()).toContain("/chat/zzzzzzzzzzzz");
  });

  test("?c=<truly invalid: special chars> does not navigate to chat", async ({ page }) => {
    await goToStart(page);
    await page.goto("/?c=!!!invalid!!!"); // special chars fail regex
    await page.waitForTimeout(1500);
    expect(page.url()).not.toContain("/chat/");
  });

  test("?c=<11 chars> too short — does not navigate to chat", async ({ page }) => {
    await goToStart(page);
    await page.goto("/?c=abcdef12345"); // only 11 chars
    await page.waitForTimeout(1500);
    expect(page.url()).not.toContain("/chat/");
  });

  test("/c/<chatId> share link route — redirects correctly to /chat/:chatId", async ({ page }) => {
    await goToStart(page);
    const id = randomChatId();
    await page.goto(`/c/${id}`);
    await page.waitForTimeout(1500);
    const url = page.url();
    expect(url).toContain(`/chat/${id}`);
  });

  test("/chat/<validId> renders chat page", async ({ page }) => {
    await goToStart(page);
    const id = randomChatId();
    await page.goto(`/chat/${id}`);
    await expect(
      page.getByRole("button", { name: "Leave chat" })
        .or(page.locator('[aria-label="Message input"]'))
        .first()
    ).toBeVisible({ timeout: 10_000 });
  });

  test("/match renders matchmaking page", async ({ page }) => {
    await goToStart(page);
    await page.goto("/match");
    await expect(
      page.locator("text=🔥").or(page.getByRole("button", { name: "Cancel" })).first()
    ).toBeVisible({ timeout: 8000 });
  });

  test("navigating from chat to leave returns to /", async ({ page }) => {
    await goToStart(page);
    const id = randomChatId();
    await page.goto(`/chat/${id}`);
    await expect(page.getByRole("button", { name: "Leave chat" })).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Leave chat" }).click();
    const hasModal = await page.locator("text=Leave this chat?").isVisible({ timeout: 2000 }).catch(() => false);
    if (hasModal) {
      await page.getByRole("button", { name: /leave/i }).last().click();
    }
    await expect(page).toHaveURL("/", { timeout: 5000 });
  });
});
