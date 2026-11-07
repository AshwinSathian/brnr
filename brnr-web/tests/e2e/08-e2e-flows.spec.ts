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
    await page.getByLabel("Have a code or link?").fill(randomChatId());
    await page.getByRole("button", { name: "Join", exact: true }).click();
    await expect(page).toHaveURL(/\/chat$/, { timeout: 5000 });
  });

  test("theme change in settings persists on navigation", async ({ page }) => {
    await goToStart(page);
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await page.getByRole("radio", { name: "Light" }).check();

    // Navigate somewhere and back
    await page.goto("/start");
    await page.waitForSelector("text=Start a chat", { timeout: 10_000 });
    expect(await page.locator("html").getAttribute("data-theme")).toBe("light");
  });

  test("paste into code input fills correctly", async ({ page }) => {
    await goToStart(page);
    const chatId = randomChatId();
    const codeInput = page.getByLabel("Have a code or link?");
    await codeInput.focus();
    // A real paste goes through the native field: the link lands as typed, lowercase.
    await page.keyboard.insertText(`https://brnr.ashwinsathian.com/c#${chatId.toUpperCase()}.1h`);
    expect(await codeInput.inputValue()).toBe(`https://brnr.ashwinsathian.com/c#${chatId}.1h`);
  });

});
