import { test, expect } from "@playwright/test";
import { goToStart, mockChatAvailability } from "./helpers";

test.describe("Start Page", () => {
  test.beforeEach(async ({ page }) => {
    await goToStart(page);
  });

  test("renders BRNR logo with gradient-text class", async ({ page }) => {
    await expect(page.locator(".gradient-text").first()).toHaveText("BRNR");
  });

  test("renders tagline", async ({ page }) => {
    await expect(page.locator("text=No accounts. No history. Encrypted end-to-end.")).toBeVisible();
  });

  test("settings button opens settings drawer", async ({ page }) => {
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(
      page.locator("text=Appearance").or(page.locator("text=APPEARANCE")).first()
    ).toBeVisible({ timeout: 4000 });
  });

  test("Meet a stranger section is visible", async ({ page }) => {
    await expect(page.locator("text=Meet a stranger")).toBeVisible();
  });

  test("all 4 TTL options visible", async ({ page }) => {
    for (const label of ["1 hour", "4 hours", "24 hours", "This session"]) {
      await expect(page.getByRole("button", { name: label, exact: true })).toBeVisible();
    }
  });

  test("TTL 1 hour shows correct description on click", async ({ page }) => {
    await page.locator("button", { hasText: "1 hour" }).click();
    await expect(page.locator("text=Messages expire in 1 hr")).toBeVisible();
  });

  test("TTL 4 hours shows correct description on click", async ({ page }) => {
    await page.getByRole("button", { name: "4 hours", exact: true }).click();
    await expect(page.locator("text=Messages expire in 4 hrs")).toBeVisible();
  });

  test("TTL 24 hours shows correct description on click", async ({ page }) => {
    await page.locator("button", { hasText: "24 hours" }).click();
    await expect(page.locator("text=Messages expire in 24 hrs")).toBeVisible();
  });

  test("TTL This session shows correct description on click", async ({ page }) => {
    await page.locator("button", { hasText: "This session" }).click();
    await expect(page.locator("text=Deleted when everyone leaves")).toBeVisible();
  });

  test("Start new chat shows chat created card", async ({ page }) => {
    await page.getByRole("button", { name: "Start new chat" }).click();
    await expect(page.locator("text=Chat created!")).toBeVisible({ timeout: 5000 });
  });

  test("Chat created card shows uppercase code with · separators", async ({ page }) => {
    await page.getByRole("button", { name: "Start new chat" }).click();
    await expect(page.locator("text=Chat created!")).toBeVisible({ timeout: 5000 });
    // Look for the code display (format: XXXX · XXXX · XXXX)
    const code = page.locator("p").filter({ hasText: /^[A-Z0-9]{4} · [A-Z0-9]{4} · [A-Z0-9]{4}$/ });
    await expect(code).toBeVisible({ timeout: 3000 });
  });

  test("Chat created card shows copy link button", async ({ page }) => {
    await page.getByRole("button", { name: "Start new chat" }).click();
    await expect(page.locator("text=Chat created!")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("button", { hasText: /copy invite link/i })).toBeVisible();
  });

  test("Chat created card shows copy code button", async ({ page }) => {
    await page.getByRole("button", { name: "Start new chat" }).click();
    await expect(page.locator("text=Chat created!")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("button", { hasText: /^copy code$/i })).toBeVisible();
  });

  test("Chat created card shows enter chat button", async ({ page }) => {
    await page.getByRole("button", { name: "Start new chat" }).click();
    await expect(page.locator("text=Chat created!")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("button", { hasText: /enter chat/i })).toBeVisible();
  });

  test("Enter chat button navigates to /chat/:chatId", async ({ page }) => {
    await page.getByRole("button", { name: "Start new chat" }).click();
    await expect(page.locator("text=Chat created!")).toBeVisible({ timeout: 5000 });
    await page.locator("button", { hasText: /enter chat/i }).click();
    await expect(page).toHaveURL(/\/chat\/[a-z0-9]{12}/, { timeout: 5000 });
  });

  test("Auto-enter countdown text 'Auto-entering in 5 seconds…' shown", async ({ page }) => {
    await page.getByRole("button", { name: "Start new chat" }).click();
    await expect(page.locator("text=Auto-entering in 5 seconds")).toBeVisible({ timeout: 5000 });
  });

  test("Copy code button shows 'Copied!' feedback", async ({ page }) => {
    await page.getByRole("button", { name: "Start new chat" }).click();
    await expect(page.locator("text=Chat created!")).toBeVisible({ timeout: 5000 });
    await page.locator("button", { hasText: /^copy code$/i }).click();
    await expect(page.locator("button", { hasText: /^copied!$/i })).toBeVisible({ timeout: 3000 });
  });

  test("Copy invite link button shows 'Link copied!' feedback", async ({ page }) => {
    await page.getByRole("button", { name: "Start new chat" }).click();
    await expect(page.locator("text=Chat created!")).toBeVisible({ timeout: 5000 });
    await page.locator("button", { hasText: /copy invite link/i }).click();
    await expect(page.locator("button", { hasText: /link copied!/i })).toBeVisible({ timeout: 3000 });
  });

  test("'Or join with a code' divider and label visible", async ({ page }) => {
    await expect(page.locator("text=Or join with a code")).toBeVisible();
    await expect(page.locator("label", { hasText: /chat code/i })).toBeVisible();
  });

  test("Join chat button disabled when no code entered", async ({ page }) => {
    await expect(page.getByRole("button", { name: "Join chat" })).toBeDisabled();
  });

  test("Code input accepts 12 alphanumeric characters", async ({ page }) => {
    const codeInput = page.locator('input[aria-label="Chat code"]');
    await codeInput.fill("abc123def456");
    await expect(codeInput).toHaveValue("abc123def456");
  });

  test("Code input downcases uppercase input", async ({ page }) => {
    const codeInput = page.locator('input[aria-label="Chat code"]');
    await codeInput.fill("ABC123DEF456");
    expect(await codeInput.inputValue()).toBe("abc123def456");
  });

  test("Code input strips non-alphanumeric chars", async ({ page }) => {
    const codeInput = page.locator('input[aria-label="Chat code"]');
    await codeInput.fill("abc!@#def456");
    const val = await codeInput.inputValue();
    expect(val).toMatch(/^[a-z0-9]+$/);
  });

  test("Code input caps at 12 characters", async ({ page }) => {
    const codeInput = page.locator('input[aria-label="Chat code"]');
    await codeInput.fill("abc123def456789");
    expect(await codeInput.inputValue()).toBe("abc123def456");
  });

  test("Join button enables after 12-char valid code (API returns open)", async ({ page }) => {
    const codeInput = page.locator('input[aria-label="Chat code"]');
    await codeInput.fill("aabbccddeeff");
    await page.waitForTimeout(1000);
    await expect(page.getByRole("button", { name: "Join chat" })).not.toBeDisabled({ timeout: 4000 });
  });

  test("Code availability status label shows 'Available' for open chat", async ({ page }) => {
    const codeInput = page.locator('input[aria-label="Chat code"]');
    await codeInput.fill("aabbccddeeff");
    await expect(page.locator("text=Available")).toBeVisible({ timeout: 5000 });
  });

  test("Code availability status shows 'Chat full' for full chat", async ({ page }) => {
    await mockChatAvailability(page, "full");
    const codeInput = page.locator('input[aria-label="Chat code"]');
    await codeInput.fill("aabbccddeeff");
    await expect(
      page.locator("text=Chat full").or(page.locator("text=full", { exact: false })).first()
    ).toBeVisible({ timeout: 5000 });
    // Join button should be disabled for full chat
    await expect(page.getByRole("button", { name: "Join chat" })).toBeDisabled({ timeout: 3000 });
  });

  test("Random match opt-in shown when random chat disabled", async ({ page }) => {
    await page.locator("button", { hasText: "Meet a stranger" }).click();
    await expect(page.locator("text=Enable random chat?")).toBeVisible({ timeout: 3000 });
    await expect(page.locator("button", { hasText: /enable \+ go/i })).toBeVisible();
    await expect(page.locator("button", { hasText: /cancel/i })).toBeVisible();
  });

  test("Cancel opt-in restores 'Meet a stranger' button", async ({ page }) => {
    await page.locator("button", { hasText: "Meet a stranger" }).click();
    await expect(page.locator("text=Enable random chat?")).toBeVisible({ timeout: 3000 });
    await page.locator("button", { hasText: /cancel/i }).click();
    await expect(page.locator("button", { hasText: "Meet a stranger" })).toBeVisible({ timeout: 3000 });
  });

  test("Share link URL: /c/<chatId> routes correctly to /chat/<chatId>", async ({ page }) => {
    await page.getByRole("button", { name: "Start new chat" }).click();
    await expect(page.locator("text=Chat created!")).toBeVisible({ timeout: 5000 });

    // Capture the chat ID from display
    const codeEl = page.locator("p").filter({ hasText: /^[A-Z0-9]{4} · [A-Z0-9]{4} · [A-Z0-9]{4}$/ });
    const codeText = await codeEl.textContent();
    const chatId = codeText?.replace(/ · /g, "").toLowerCase() ?? "";

    await page.locator("button", { hasText: /copy invite link/i }).click();
    await expect(page.locator("button", { hasText: /link copied!/i })).toBeVisible({ timeout: 3000 });

    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    // URL should use window.location.origin (not hardcoded domain)
    expect(clipboard).toContain(`/c/${chatId}`);
    expect(clipboard).toMatch(/^https?:\/\//); // should be an absolute URL

    // Navigate to the share link path — /c/:chatId should redirect to /chat/:chatId
    const path = clipboard.replace(/^https?:\/\/[^/]+/, "");
    await page.goto(path);
    await page.waitForTimeout(1500);
    // After fix: /c/<chatId> route redirects to /chat/<chatId>
    expect(page.url()).toContain(`/chat/${chatId}`);
  });

  test("Footer copy visible", async ({ page }) => {
    await expect(page.locator("text=Create a chat, share the code, start talking.")).toBeVisible();
  });
});
