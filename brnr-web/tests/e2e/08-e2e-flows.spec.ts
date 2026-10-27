import { test, expect } from "@playwright/test";
import { goToStart, mockAuth, randomChatId } from "./helpers";

test.describe("E2E Flows", () => {
  test("full flow: first visit → start a chat → back to Start", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Start a chat" }).click();
    await expect(page).toHaveURL(/\/chat$/, { timeout: 5000 });
    await page.getByRole("button", { name: "Back to start" }).click();
    await expect(page).toHaveURL("/", { timeout: 5000 });
  });

  test("join via code input: fill code → join → chat", async ({ page }) => {
    await goToStart(page);
    await page.locator('input[aria-label="Chat code"]').fill(randomChatId());
    await page.getByRole("button", { name: "Join chat" }).click();
    await expect(page).toHaveURL(/\/chat$/, { timeout: 5000 });
  });

  test("theme change in settings persists on navigation", async ({ page }) => {
    await goToStart(page);
    await page.getByRole("button", { name: "Settings" }).click();
    await page.waitForTimeout(350);
    await page.getByRole("radio", { name: "Light" }).check();

    // Navigate somewhere and back
    await page.goto("/start");
    await page.waitForSelector("text=Start a chat", { timeout: 10_000 });
    expect(await page.locator("html").getAttribute("data-theme")).toBe("light");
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

});
