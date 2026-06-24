import { test, expect } from "@playwright/test";
import { goToStart, goToChat, randomChatId } from "./helpers";

test.describe("Accessibility & Responsiveness", () => {
  test("start page has no horizontal overflow", async ({ page }) => {
    await goToStart(page);
    const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
    expect(bodyWidth).toBeLessThanOrEqual(page.viewportSize()!.width + 2);
  });

  test("settings button has aria-label", async ({ page }) => {
    await goToStart(page);
    await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
  });

  test("chat code input has aria-label", async ({ page }) => {
    await goToStart(page);
    await expect(page.locator('input[aria-label="Chat code"]')).toBeVisible();
  });

  test("join chat button accessible by name", async ({ page }) => {
    await goToStart(page);
    await expect(page.getByRole("button", { name: "Join chat" })).toBeVisible();
  });

  test("send message button has aria-label", async ({ page }) => {
    const chatId = randomChatId();
    await goToChat(page, chatId);
    await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
  });

  test("leave chat button has aria-label", async ({ page }) => {
    const chatId = randomChatId();
    await goToChat(page, chatId);
    await expect(page.getByRole("button", { name: "Leave chat" })).toBeVisible();
  });

  test("page has a document title", async ({ page }) => {
    await goToStart(page);
    expect((await page.title()).length).toBeGreaterThan(0);
  });

  test("TTL buttons are at least 40px tall (touch target)", async ({ page }) => {
    await goToStart(page);
    const labels = ["1 hour", "4 hours", "24 hours", "This session"];
    for (const label of labels) {
      const box = await page.getByRole("button", { name: label, exact: true }).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
    }
  });

  test("start new chat button is at least 44px tall", async ({ page }) => {
    await goToStart(page);
    const box = await page.getByRole("button", { name: "Start new chat" }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  });

  test("meet a stranger button is at least 44px tall", async ({ page }) => {
    await goToStart(page);
    const box = await page.locator("button", { hasText: "Meet a stranger" }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  });

  test("chat page has no horizontal overflow", async ({ page }) => {
    await goToChat(page);
    const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
    expect(bodyWidth).toBeLessThanOrEqual(page.viewportSize()!.width + 2);
  });

  test("no critical JS errors on start page", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await goToStart(page);
    await page.waitForTimeout(2000);
    const critical = errors.filter(
      (e) => !e.includes("ResizeObserver") && !e.includes("Socket") && !e.includes("WebSocket"),
    );
    expect(critical).toHaveLength(0);
  });

  test("no critical JS errors on chat page", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await goToChat(page);
    await page.waitForTimeout(3000);
    const critical = errors.filter(
      (e) => !e.includes("ResizeObserver") && !e.includes("Socket") && !e.includes("WebSocket"),
    );
    expect(critical).toHaveLength(0);
  });

  test("mobile viewport: start page renders correctly (Pixel 5 width)", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 851 });
    await goToStart(page);
    await expect(page.locator(".gradient-text").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Start new chat" })).toBeVisible();
    // No horizontal overflow on mobile
    const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
    expect(bodyWidth).toBeLessThanOrEqual(393 + 2);
  });
});
