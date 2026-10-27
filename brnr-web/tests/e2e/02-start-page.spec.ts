import { test, expect } from "@playwright/test";
import { goToStart, mockChatAvailability } from "./helpers";

test.describe("Start Page", () => {
  test.beforeEach(async ({ page }) => {
    await goToStart(page);
  });

  test("renders the BRNR wordmark as the page heading", async ({ page }) => {
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("BRNR");
  });

  test("renders tagline", async ({ page }) => {
    await expect(page.locator("text=No accounts. End-to-end encrypted. Messages gone within 24 hours.")).toBeVisible();
  });

  test("settings button opens settings drawer", async ({ page }) => {
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(
      page.locator("text=Appearance").or(page.locator("text=APPEARANCE")).first()
    ).toBeVisible({ timeout: 4000 });
  });

  test("all 4 TTL options visible", async ({ page }) => {
    for (const label of ["1 hour", "4 hours", "24 hours", "This session"]) {
      await expect(page.getByRole("radio", { name: label, exact: true })).toBeVisible();
    }
  });

  test("TTL 1 hour shows correct description on click", async ({ page }) => {
    await page.getByRole("radio", { name: "1 hour" }).check();
    await expect(page.locator("text=Our server burns each message 1 hour after it's sent")).toBeVisible();
  });

  test("TTL 4 hours shows correct description on click", async ({ page }) => {
    await page.getByRole("radio", { name: "4 hours", exact: true }).check();
    await expect(page.locator("text=Our server burns each message 4 hours after it's sent")).toBeVisible();
  });

  test("TTL 24 hours shows correct description on click", async ({ page }) => {
    await page.getByRole("radio", { name: "24 hours" }).check();
    await expect(page.locator("text=Our server burns each message 24 hours after it's sent")).toBeVisible();
  });

  test("TTL This session shows correct description on click", async ({ page }) => {
    await page.getByRole("radio", { name: "This session" }).check();
    await expect(page.locator("text=Gone 10 minutes after you've both left, or 24 hours after it started.")).toBeVisible();
  });

  test("Start a chat creates the chat on the server and opens /chat, code not in the URL", async ({ page }) => {
    const created = page.waitForRequest((r) => r.url().endsWith("/v1/chats") && r.method() === "POST");
    await page.getByRole("radio", { name: "1 hour" }).check();
    await page.getByRole("button", { name: "Start a chat" }).click();
    const body = (await created).postDataJSON() as Record<string, string>;
    expect(body.chatTtl).toBe("1h");
    expect(body.deviceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.signPk).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.seatSecretHash).toMatch(/^[a-f0-9]{64}$/);
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.locator('[aria-label="Message input"]')).toBeVisible();
  });

  test("the waiting chat shows the code lowercase in three groups", async ({ page }) => {
    await page.getByRole("button", { name: "Start a chat" }).click();
    await expect(page.locator("p, span, div").filter({ hasText: /^[0-9a-z]{4} [0-9a-z]{4} [0-9a-z]{4}$/ }).first()).toBeVisible();
  });

  test("'Or join with a code' divider and label visible", async ({ page }) => {
    await expect(page.locator("text=Or join with a code")).toBeVisible();
    await expect(page.locator("label", { hasText: /chat code/i })).toBeVisible();
  });

  test("Join chat with no code says what a code is", async ({ page }) => {
    await page.getByRole("button", { name: "Join chat" }).click();
    await expect(page.getByText("Codes are 12 characters, letters and numbers.")).toBeVisible();
  });

  test("Code input accepts 12 alphanumeric characters", async ({ page }) => {
    const codeInput = page.locator('input[aria-label="Chat code"]');
    await codeInput.fill("abc123def456");
    await expect(codeInput).toHaveValue("abc123def456");
  });

  test("Code input downcases, and reads O as 0 and I or L as 1", async ({ page }) => {
    const codeInput = page.locator('input[aria-label="Chat code"]');
    await codeInput.fill("ABC123DEF456");
    expect(await codeInput.inputValue()).toBe("abc123def456");
    await codeInput.fill("OIL0-abcd-ef23");
    expect(await codeInput.inputValue()).toBe("0110abcdef23");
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

  test("checks availability only on submit, with the code in the body", async ({ page }) => {
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    await page.locator('input[aria-label="Chat code"]').fill("aabbccddeeff");
    await page.waitForTimeout(500);
    expect(urls.filter((u) => u.includes("availability"))).toEqual([]);
    const req = page.waitForRequest("**/v1/chats/availability");
    await page.getByRole("button", { name: "Join chat" }).click();
    expect((await req).postDataJSON()).toEqual({ code: "aabbccddeeff" });
    await expect(page).toHaveURL(/\/chat$/);
    expect(urls.some((u) => u.includes("aabbccddeeff"))).toBe(false);
  });

  test("a typo code says no chat has it", async ({ page }) => {
    await mockChatAvailability(page, "not_found");
    await page.locator('input[aria-label="Chat code"]').fill("aabbccddeeff");
    await page.getByRole("button", { name: "Join chat" }).click();
    await expect(page.getByText("No chat with that code. Check it with your contact.")).toBeVisible();
    await expect(page).not.toHaveURL(/\/chat$/);
  });

  test("a full or ended chat says so", async ({ page }) => {
    await mockChatAvailability(page, "unavailable");
    await page.locator('input[aria-label="Chat code"]').fill("aabbccddeeff");
    await page.getByRole("button", { name: "Join chat" }).click();
    await expect(page.getByText("That chat already has two people, or it has ended.")).toBeVisible();
  });

  test("Footer copy visible", async ({ page }) => {
    await expect(page.locator("text=Create a chat, share the code, start talking.")).toBeVisible();
  });
});
