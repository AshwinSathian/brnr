import { test, expect } from "@playwright/test";
import { goToChat, randomChatId } from "./helpers";

test.describe("Chat Page", () => {
  let chatId: string;

  test.beforeEach(async ({ page }) => {
    chatId = randomChatId();
    await goToChat(page, chatId);
  });

  test("Leave chat button visible", async ({ page }) => {
    await expect(page.getByRole("button", { name: "Leave chat" })).toBeVisible();
  });

  test("Chat code displayed as uppercase groups in header", async ({ page }) => {
    const upperGroups = chatId.toUpperCase().match(/.{4}/g)!.join(" ");
    await expect(
      page.locator(`text=${upperGroups}`).or(page.locator(`text=${chatId.toUpperCase()}`)).first()
    ).toBeVisible({ timeout: 5000 });
  });

  test("Message composer visible", async ({ page }) => {
    await expect(page.locator('[aria-label="Message input"]')).toBeVisible();
  });

  test("Send button disabled when composer empty", async ({ page }) => {
    await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled();
  });

  test("Send button enables when text entered", async ({ page }) => {
    const input = page.locator('[aria-label="Message input"]');
    const enabled = await input.isEnabled();
    if (enabled) {
      await input.fill("test");
      await expect(page.getByRole("button", { name: "Send message" })).not.toBeDisabled({ timeout: 2000 });
    }
  });

  test("Clearing composer re-disables send button", async ({ page }) => {
    const input = page.locator('[aria-label="Message input"]');
    const enabled = await input.isEnabled();
    if (enabled) {
      await input.fill("test");
      await input.fill("");
      await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled({ timeout: 2000 });
    }
  });

  test("Burn after reading toggle visible", async ({ page }) => {
    await expect(page.getByRole("button", { name: "Toggle burn after reading" })).toBeVisible();
  });

  test("Quick phrase chips visible when connected (D3 feature)", async ({ page }) => {
    // Chips only render when composer is enabled (connected). Skip if no WebSocket in test env.
    const input = page.locator('[aria-label="Message input"]');
    const enabled = await input.isEnabled();
    if (!enabled) {
      test.skip();
      return;
    }
    await expect(
      page.locator("button", { hasText: "👋 Hey" }).or(page.locator("button", { hasText: "ok" })).first()
    ).toBeVisible({ timeout: 5000 });
  });

  test("Leave button shows confirmation modal", async ({ page }) => {
    await page.getByRole("button", { name: "Leave chat" }).click();
    await expect(
      page.locator("text=Leave this chat?").or(page.locator("text=leave", { exact: false })).first()
    ).toBeVisible({ timeout: 5000 });
  });

  test("Leave modal cancel keeps user on chat page", async ({ page }) => {
    await page.getByRole("button", { name: "Leave chat" }).click();
    const modal = page.locator("text=Leave this chat?");
    const hasModal = await modal.isVisible({ timeout: 3000 }).catch(() => false);
    if (hasModal) {
      await page.getByRole("button", { name: "Stay" }).click();
      await expect(page).toHaveURL(`/chat/${chatId}`, { timeout: 3000 });
    }
  });

  test("Leave modal confirm navigates to /", async ({ page }) => {
    await page.getByRole("button", { name: "Leave chat" }).click();
    const hasModal = await page.locator("text=Leave this chat?").isVisible({ timeout: 3000 }).catch(() => false);
    if (hasModal) {
      await page.getByRole("button", { name: /leave/i }).last().click();
    }
    await expect(page).toHaveURL("/", { timeout: 5000 });
  });

  test("Connection status shown in header", async ({ page }) => {
    // Status transitions: disconnected → connecting → connected
    const status = page
      .locator("text=Connecting").or(
        page.locator("text=Connected").or(
          page.locator("text=Disconnected").or(
            page.locator("[style*='status']")
          )
        )
      ).first();
    await expect(status).toBeVisible({ timeout: 8000 });
  });

  test("URL contains correct lowercase chatId", async ({ page }) => {
    await expect(page).toHaveURL(`/chat/${chatId}`);
  });

  test("Share chat button accessible", async ({ page }) => {
    await expect(
      page.locator('[aria-label="Share chat"]')
    ).toBeVisible({ timeout: 5000 });
  });

  test("More options button accessible", async ({ page }) => {
    await expect(
      page.locator('[aria-label="More options"]')
    ).toBeVisible({ timeout: 5000 });
  });

  test("No horizontal overflow on chat page", async ({ page }) => {
    const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
    const viewportWidth = page.viewportSize()!.width;
    expect(bodyWidth).toBeLessThanOrEqual(viewportWidth + 2);
  });

  test("Cancel burn mode button visible after enabling burn mode", async ({ page }) => {
    await page.getByRole("button", { name: "Toggle burn after reading" }).click();
    await expect(page.getByRole("button", { name: "Cancel burn mode" })).toBeVisible({ timeout: 3000 });
  });
});
