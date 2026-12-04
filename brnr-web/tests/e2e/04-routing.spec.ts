import { test, expect } from "@playwright/test";
import { goToChat, goToStart, mockAuth, randomChatId, observe } from "./helpers";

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
    await expect(page).toHaveURL("/");
  });

  test("/privacy renders privacy content", async ({ page }) => {
    await mockAuth(page);
    await page.goto("/privacy");
    await expect(page.locator("text=Privacy").first()).toBeVisible({ timeout: 8000 });
  });

  // Before the tap the page may only ask whether the chat can be joined (sign-in and the
  // availability check, which claims nothing); the seat is claimed on /chat after the tap.
  const CHECK_ONLY = /\/v1\/(auth\/burner|chats\/availability)$/;

  test("/c#<code> reads the fragment, drops it from the URL, and claims nothing before the tap", async ({ page }) => {
    await goToStart(page);
    const id = randomChatId();
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    await page.goto(`/c#${id.toUpperCase()}`);
    await expect(page.getByRole("button", { name: "Join this chat" })).toBeVisible();
    await expect(page).toHaveURL(/\/c$/);
    expect(page.url()).not.toContain(id);
    await expect(page.getByText(`${id.slice(0, 4)} ${id.slice(4, 8)} ${id.slice(8)}`)).toBeVisible();
    await observe(page, 500);
    expect(urls.filter((u) => u.includes("/v1/") && !CHECK_ONLY.test(u))).toEqual([]);
    expect(urls.some((u) => u.includes(id))).toBe(false);

    await page.getByRole("button", { name: "Join this chat" }).click();
    await expect(page).toHaveURL(/\/chat$/);
    expect(page.url()).not.toContain(id);
  });

  test("the invite page explains itself and shows the timer from the link, with no claim before the tap (UX-10)", async ({ page }) => {
    await goToStart(page);
    const id = randomChatId();
    const reqs: Array<{ url: string; type: string }> = [];
    page.on("request", (r) => reqs.push({ url: r.url(), type: r.resourceType() }));
    await page.goto(`/c#${id}.4h`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Someone invited you to a burner chat");
    await expect(page.getByText("This link says: messages burn 4 hours after they're sent, or when the chat ends if that's sooner.")).toBeVisible();
    await expect(page.getByText("Only one person can join with this link.")).toBeVisible();
    await expect(page.getByRole("link", { name: "How BRNR handles your data" })).toBeVisible();
    await expect(page).toHaveTitle("Join chat · BRNR");
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute("content", "noindex");
    await observe(page, 1500);
    // The page load fetches the app's own files; the app only checks availability.
    const calls = reqs.filter((r) => (["fetch", "xhr", "websocket", "eventsource"].includes(r.type) || r.url.includes("/v1/")) && !CHECK_ONLY.test(r.url));
    expect(calls).toEqual([]);
    expect(reqs.some((r) => r.url.includes(id))).toBe(false);
    // An unknown timer in the fragment is not shown.
    await page.goto(`/c#${id}.forever`);
    await expect(page.getByText("Messages burn within 24 hours.")).toBeVisible();
  });

  test("each route has its own title, and focus moves to the new page's h1 (A11Y-7, WQ-14)", async ({ page }) => {
    await goToStart(page);
    await expect(page).toHaveTitle("BRNR: burner chats for two");
    await page.goto(`/c#${randomChatId()}`);
    await page.getByRole("link", { name: "How BRNR handles your data" }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page).toHaveTitle("Privacy · BRNR");
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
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
