import { test, expect } from "@playwright/test";
import { goToChat, goToStart, mockAuth, randomChatId } from "./helpers";

test.describe("Routing & Deep Links", () => {
  test("/start always shows start page", async ({ page }) => {
    await goToStart(page);
    await expect(page.locator("text=Start a chat")).toBeVisible();
  });

  test("/ shows start page", async ({ page }) => {
    await goToStart(page);
    await page.goto("/");
    await expect(page.locator("text=Start a chat")).toBeVisible({ timeout: 10_000 });
  });

  test("first visit (no prefs) lands on Start, with no onboarding", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/");
    await expect(page.locator("text=Start a chat")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/let's go|how it works|your identity/i)).toHaveCount(0);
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

  test("/c#<code> reads the fragment, drops it from the URL, and calls nothing before the tap", async ({ page }) => {
    await goToStart(page);
    const id = randomChatId();
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    await page.goto(`/c#${id.toUpperCase()}`);
    await expect(page.getByRole("button", { name: "Join chat" })).toBeVisible();
    await expect(page).toHaveURL(/\/c$/);
    expect(page.url()).not.toContain(id);
    await expect(page.getByText(`${id.slice(0, 4)} ${id.slice(4, 8)} ${id.slice(8)}`)).toBeVisible();
    await page.waitForTimeout(500);
    expect(urls.filter((u) => u.includes("/v1/") && !u.includes("/auth/"))).toEqual([]);
    expect(urls.some((u) => u.includes(id))).toBe(false);

    await page.getByRole("button", { name: "Join chat" }).click();
    await expect(page).toHaveURL(/\/chat$/);
    expect(page.url()).not.toContain(id);
  });

  test("/c with no code or a bad one says the link has no code", async ({ page }) => {
    await goToStart(page);
    for (const path of ["/c", "/c#tooshort", "/c#a1b2c3d4e5fu"]) {
      await page.goto(path);
      await expect(page.getByText("This link has no chat code.")).toBeVisible();
    }
  });

  test("/chat with no chat open goes to Start", async ({ page }) => {
    await goToStart(page);
    await page.evaluate(() => sessionStorage.removeItem("brnr.chat"));
    await page.goto("/chat");
    await expect(page).toHaveURL("/");
  });

  test("old path links (/c/<code>, /chat/<code>) don't open a chat", async ({ page }) => {
    await goToStart(page);
    const id = randomChatId();
    for (const path of [`/c/${id}`, `/chat/${id}`]) {
      await page.goto(path);
      await expect(page).toHaveURL("/");
    }
  });

  test("the back arrow returns to Start", async ({ page }) => {
    await goToChat(page);
    await page.getByRole("button", { name: "Back to start" }).click();
    await expect(page).toHaveURL("/", { timeout: 5000 });
  });
});
