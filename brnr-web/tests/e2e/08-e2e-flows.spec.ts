import { test, expect } from "@playwright/test";
import { goToStart, makeInvite, mockAuth, mockChatAvailability } from "./helpers";

test.describe("E2E Flows", () => {
  test("full flow: first visit → start a chat → back to Start", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Start a chat" }).click();
    await expect(page).toHaveURL(/\/chat$/, { timeout: 5000 });
    await page.getByRole("button", { name: "Back to start" }).click();
    await expect(page).toHaveURL("/", { timeout: 5000 });
  });

  test("join via a pasted link: paste → Join → invite page → Join this chat → chat", async ({ page }) => {
    await goToStart(page);
    const { bundle, link } = makeInvite();
    await mockChatAvailability(page, "waiting", bundle);
    await page.getByLabel("Have a link?").fill(`https://brnr.ashwinsathian.com${link}`);
    await page.getByRole("button", { name: "Join", exact: true }).click();
    await page.getByRole("button", { name: "Join this chat" }).click();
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

  test("paste into the link field keeps it exactly", async ({ page }) => {
    await goToStart(page);
    const url = `https://brnr.ashwinsathian.com${makeInvite().link}`;
    const codeInput = page.getByLabel("Have a link?");
    await codeInput.focus();
    // A real paste goes through the native field: the link lands as sent (the invite is case-sensitive).
    await page.keyboard.insertText(url);
    expect(await codeInput.inputValue()).toBe(url);
  });

});
