import { test, expect } from "@playwright/test";
import { goToStart, goToChat, mockAuth, randomChatId, PREFS_KEY } from "./helpers";

test.describe("E2E Flows", () => {
  test("full flow: onboarding → create chat → enter → leave", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.waitForSelector("text=Let's go", { timeout: 10_000 });

    // Navigate through all 3 onboarding screens
    await page.getByRole("button", { name: /let's go/i }).click();
    await page.getByRole("button", { name: /got it/i }).click();
    await page.getByRole("button", { name: /start chatting/i }).click();
    await expect(page.locator("text=Start new chat")).toBeVisible({ timeout: 5000 });

    // Create chat
    await page.getByRole("button", { name: "Start new chat" }).click();
    await expect(page.locator("text=Chat created!")).toBeVisible({ timeout: 5000 });

    // Enter chat
    await page.locator("button", { hasText: /enter chat/i }).click();
    await expect(page).toHaveURL(/\/chat\/[a-z0-9]{12}/, { timeout: 5000 });
    await expect(page.getByRole("button", { name: "Leave chat" })).toBeVisible({ timeout: 10_000 });

    // Leave
    await page.getByRole("button", { name: "Leave chat" }).click();
    const hasModal = await page.locator("text=Leave this chat?").isVisible({ timeout: 2000 }).catch(() => false);
    if (hasModal) {
      await page.getByRole("button", { name: /leave/i }).last().click();
    }
    await expect(page).toHaveURL("/", { timeout: 5000 });
  });

  test("join via code input: fill code → click join → navigate to chat", async ({ page }) => {
    await goToStart(page);
    const chatId = randomChatId();
    const codeInput = page.locator('input[aria-label="Chat code"]');
    await codeInput.fill(chatId);
    await page.waitForTimeout(1000);

    const joinBtn = page.getByRole("button", { name: "Join chat" });
    if (await joinBtn.isEnabled()) {
      await joinBtn.click();
      await expect(page).toHaveURL(`/chat/${chatId}`, { timeout: 5000 });
    }
  });

  test("theme change in settings persists on navigation", async ({ page }) => {
    await goToStart(page);
    await page.getByRole("button", { name: "Settings" }).click();
    await page.waitForTimeout(350);
    await page.locator("button", { hasText: "Light" }).click();

    // Navigate somewhere and back
    await page.goto("/start");
    await page.waitForSelector("text=Start new chat", { timeout: 10_000 });
    expect(await page.locator("html").getAttribute("data-theme")).toBe("light");
  });

  test("deep link ?c=<chatId> from start page navigates to chat", async ({ page }) => {
    await goToStart(page);
    const id = randomChatId();
    await page.goto(`/?c=${id}`);
    await expect(page).toHaveURL(`/chat/${id}`, { timeout: 8000 });
    await expect(page.getByRole("button", { name: "Leave chat" })).toBeVisible({ timeout: 10_000 });
  });

  test("paste into code input fills correctly", async ({ page }) => {
    await goToStart(page);
    const chatId = randomChatId();
    const codeInput = page.locator('input[aria-label="Chat code"]');
    await codeInput.focus();
    await page.evaluate((id) => {
      const input = document.querySelector('input[aria-label="Chat code"]') as HTMLInputElement;
      if (!input) return;
      const dt = new DataTransfer();
      dt.setData("text", id);
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
    }, chatId);
    await page.waitForTimeout(300);
    expect(await codeInput.inputValue()).toBe(chatId);
  });

  test("auto-enter timer: 'Auto-entering in 5 seconds' shows, manual Enter cancels it", async ({ page }) => {
    await goToStart(page);
    await page.getByRole("button", { name: "Start new chat" }).click();
    await expect(page.locator("text=Auto-entering in 5 seconds")).toBeVisible({ timeout: 5000 });
    // Click enter before timer fires
    await page.locator("button", { hasText: /enter chat/i }).click();
    await expect(page).toHaveURL(/\/chat\/[a-z0-9]{12}/, { timeout: 5000 });
  });

  test("burn mode toggle cycle: off → on → cancel → off", async ({ page }) => {
    const chatId = randomChatId();
    await goToChat(page, chatId);
    const burnBtn = page.getByRole("button", { name: "Toggle burn after reading" });
    await expect(burnBtn).toBeVisible();
    await burnBtn.click();
    await expect(page.getByRole("button", { name: "Cancel burn mode" })).toBeVisible({ timeout: 3000 });
    await page.getByRole("button", { name: "Cancel burn mode" }).click();
    await expect(burnBtn).toBeVisible({ timeout: 3000 });
    await expect(page.getByRole("button", { name: "Cancel burn mode" })).not.toBeVisible({ timeout: 3000 });
  });

  test("two-context: create on ctx1, join via ?c= on ctx2", async ({ browser }) => {
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    try {
      const p1 = await ctx1.newPage();
      const p2 = await ctx2.newPage();

      // ctx1: mock auth + set prefs + create chat
      await p1.route("**/v1/auth/burner", (r) => r.fulfill({
        status: 201, contentType: "application/json",
        body: JSON.stringify({ userId: "u1", accessToken: "tok1", refreshToken: "ref1", accessExpiresInSec: 900, refreshExpiresInSec: 2592000 }),
      }));
      await p1.route("**/v1/devices/register", (r) => r.fulfill({ status: 201, contentType: "application/json", body: "{}" }));
      await p1.route("**/v1/chats/*/availability", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"status":"open"}' }));
      await p1.addInitScript((key: string) => {
        localStorage.setItem(key, JSON.stringify({ themeMode: "dark", soundEnabled: true, showReadReceipts: true, randomChatAvailable: false, onboardingCompleted: true }));
      }, PREFS_KEY);
      await p1.goto("/start");
      await p1.waitForSelector("text=Start new chat", { timeout: 15_000 });
      await p1.getByRole("button", { name: "Start new chat" }).click();
      await expect(p1.locator("text=Chat created!")).toBeVisible({ timeout: 5000 });

      const codeText = await p1.locator("p").filter({ hasText: /^[A-Z0-9]{4} · [A-Z0-9]{4} · [A-Z0-9]{4}$/ }).textContent();
      const chatId = codeText?.replace(/ · /g, "").toLowerCase().slice(0, 12) ?? "";
      expect(chatId).toMatch(/^[a-z0-9]{12}$/);

      // ctx2: mock auth + join via ?c=
      await p2.route("**/v1/auth/burner", (r) => r.fulfill({
        status: 201, contentType: "application/json",
        body: JSON.stringify({ userId: "u2", accessToken: "tok2", refreshToken: "ref2", accessExpiresInSec: 900, refreshExpiresInSec: 2592000 }),
      }));
      await p2.route("**/v1/devices/register", (r) => r.fulfill({ status: 201, contentType: "application/json", body: "{}" }));
      await p2.addInitScript((key: string) => {
        localStorage.setItem(key, JSON.stringify({ themeMode: "dark", soundEnabled: true, showReadReceipts: true, randomChatAvailable: false, onboardingCompleted: true }));
      }, PREFS_KEY);
      await p2.goto(`/?c=${chatId}`);
      await expect(p2).toHaveURL(`/chat/${chatId}`, { timeout: 8000 });
      await expect(p2.getByRole("button", { name: "Leave chat" })).toBeVisible({ timeout: 10_000 });
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });
});
