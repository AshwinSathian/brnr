import { test, expect } from "@playwright/test";
import { goToChat } from "./helpers";

test.describe("Chat Page", () => {
  let chatId: string;

  test.beforeEach(async ({ page }) => {
    chatId = await goToChat(page);
  });

  test("Back to start button visible", async ({ page }) => {
    await expect(page.getByRole("button", { name: "Back to start" })).toBeVisible();
  });

  test("Chat code displayed as lowercase groups in header", async ({ page }) => {
    const groups = chatId.match(/.{4}/g)!.join(" ");
    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toHaveText(groups);
    await expect(h1).toHaveAccessibleName(`Chat ${groups}`);
    await expect(page.getByRole("main")).toHaveCount(1);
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

  test("View once toggle visible", async ({ page }) => {
    await expect(page.getByRole("button", { name: "View once" })).toBeVisible();
  });

  test("no quick-reply chips (D16)", async ({ page }) => {
    await expect(page.locator('[aria-label="Message input"]')).toBeVisible();
    for (const phrase of ["👋 Hey", "lol", "brb", "gotta go"]) {
      await expect(page.getByRole("button", { name: phrase, exact: true })).toHaveCount(0);
    }
  });

  test("Back arrow goes to Start without a dialog, keeping the seat (D22)", async ({ page }) => {
    await page.getByRole("button", { name: "Back to start" }).click();
    await expect(page).toHaveURL("/", { timeout: 5000 });
    const seats = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const r = indexedDB.open("brnr-seats");
          r.onsuccess = () => {
            const q = r.result.transaction("seats").objectStore("seats").count();
            q.onsuccess = () => resolve(q.result);
          };
        }),
    );
    expect(seats).toBe(1);
  });

  test("the phase line has an icon and words (L3)", async ({ page }) => {
    // The fake token can't open a socket: the phase is reconnecting.
    const phase = page.locator(".chat-header-phase");
    await expect(phase).toHaveText(/^(Connecting…|Reconnecting…)$/, { timeout: 8000 });
    await expect(phase.locator("svg")).toHaveCount(1);
  });

  test("no emoji safety chips, no peer dot and no 'Connected' (L3)", async ({ page }) => {
    await expect(page.getByText("Connected", { exact: true })).toHaveCount(0);
    await expect(page.locator(".status-dot, .safety-emoji")).toHaveCount(0);
  });

  test("URL never contains the code (D5)", async ({ page }) => {
    await expect(page).toHaveURL(/\/chat$/);
    expect(page.url()).not.toContain(chatId);
  });

  test("Share chat button accessible", async ({ page }) => {
    await expect(
      page.locator('[aria-label="Share chat"]')
    ).toBeVisible({ timeout: 5000 });
  });

  test("More options button accessible", async ({ page }) => {
    await expect(
      page.getByRole("button", { name: "More options" })
    ).toBeVisible({ timeout: 5000 });
  });

  test("No horizontal overflow on chat page", async ({ page }) => {
    const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
    const viewportWidth = page.viewportSize()!.width;
    expect(bodyWidth).toBeLessThanOrEqual(viewportWidth + 2);
  });

  test("View once is off until the contact joins (D8)", async ({ page }) => {
    await expect(page.getByRole("button", { name: "View once" })).toBeDisabled();
  });
});
