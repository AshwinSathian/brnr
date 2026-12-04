import { test, expect, type Page } from "@playwright/test";
import { goToChat, goToStart, makeInvite, mockAuth, mockChatAvailability, randomChatId, observe } from "./helpers";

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

  test("/ names no canonical page: the brand site on brnr. is the canonical one", async ({ page }) => {
    await goToStart(page);
    await page.goto("/");
    await expect(page.locator("text=Start a chat")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  });

  test("/privacy sends the browser to the site's privacy page", async ({ page }) => {
    // Never reach the real site: catch the navigation and answer it locally.
    const asked: string[] = [];
    await page.route("https://brnr.ashwinsathian.com/**", (r) => {
      asked.push(r.request().url());
      return r.fulfill({ status: 200, contentType: "text/html", body: "<title>site</title>" });
    });
    await mockAuth(page);
    await page.goto("/privacy");
    await expect(page).toHaveURL("https://brnr.ashwinsathian.com/privacy");
    expect(asked).toEqual(["https://brnr.ashwinsathian.com/privacy"]);
  });

  // Before the tap the page may only ask whether the chat can be joined (sign-in and the
  // availability check, which claims nothing); the seat is claimed on /chat after the tap.
  const CHECK_ONLY = /\/v1\/(auth\/burner|chats\/availability)$/;

  test("/c#<link> keeps the invite out of every request and claims nothing before the tap", async ({ page }) => {
    await goToStart(page);
    const { code, bundle, link } = makeInvite();
    await mockChatAvailability(page, "waiting", bundle);
    const urls: string[] = [];
    const sockets: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    page.on("websocket", (ws) => sockets.push(ws.url()));
    const [, , commitment, psk] = link.split(".") as [string, string, string, string];
    await page.goto(link.replace(code, code.toUpperCase()));
    await expect(page.getByRole("button", { name: "Join this chat" })).toBeVisible();
    await expect(page.getByText(`${code.slice(0, 4)} ${code.slice(4, 8)} ${code.slice(8)}`)).toBeVisible();
    await observe(page, 500);
    expect(urls.filter((u) => u.includes("/v1/") && !CHECK_ONLY.test(u))).toEqual([]);
    expect(sockets).toEqual([]);
    expect(urls.some((u) => u.includes(code) || u.includes(commitment) || u.includes(psk))).toBe(false);

    await page.getByRole("button", { name: "Join this chat" }).click();
    await expect(page).toHaveURL(/\/chat$/);
    expect(page.url()).not.toContain(code);
    expect(page.url()).not.toContain(psk);
    // The invite never goes into history state (SEC-7).
    expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain(psk);
  });

  // Links only: a code alone can't found an encrypted chat, so the page refuses it and opens no socket.
  for (const [what, path] of [
    ["a bare code", () => `/c#${randomChatId()}`],
    ["a code and timer", () => `/c#${randomChatId()}.4h`],
    ["a cut invite", () => makeInvite().link.slice(0, -4)],
  ] as const) {
    test(`${what} is refused as cut short, with no claim`, async ({ page }) => {
      await goToStart(page);
      const sockets: string[] = [];
      const api: string[] = [];
      page.on("websocket", (ws) => sockets.push(ws.url()));
      page.on("request", (r) => r.url().includes("/v1/chats") && api.push(r.url()));
      await page.goto(path());
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("This link is cut short.");
      await expect(page.getByText("Ask whoever sent it for the whole link.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Join this chat" })).toHaveCount(0);
      await observe(page, 500);
      expect(sockets).toEqual([]);
      expect(api).toEqual([]);
    });
  }

  test("a waiting chat with no bundle yet is not ready; Try again picks it up once published", async ({ page }) => {
    await goToStart(page);
    const { bundle, link } = makeInvite();
    await page.goto(link);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not ready yet. Try again in a moment.");
    await expect(page.getByText("Their BRNR is still setting up this chat.")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await expect(page.getByRole("button", { name: "Join this chat" })).toHaveCount(0);
    await mockChatAvailability(page, "waiting", bundle);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("button", { name: "Join this chat" })).toBeVisible();
  });

  /** Availability answers after `ms` with the link's own bundle. */
  async function slowCheck(page: Page, ms: number): Promise<string> {
    const { bundle, link } = makeInvite();
    await page.route("**/v1/chats/availability", async (route) => {
      await new Promise((r) => setTimeout(r, ms));
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "waiting", bundle }) });
    });
    return link;
  }

  test("a slow check says it's checking, then Join appears with no not-ready in between", async ({ page }) => {
    await goToStart(page);
    const link = await slowCheck(page, 2500);
    const headings: string[] = [];
    await page.exposeFunction("__heading", (t: string) => headings.push(t));
    await page.addInitScript(() => {
      new MutationObserver(() => {
        const h = document.querySelector("h1")?.textContent;
        if (h) (window as unknown as { __heading: (t: string) => void }).__heading(h);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await page.goto(link);
    await expect(page.getByRole("status").filter({ hasText: "Checking the link…" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Join this chat" })).toBeVisible({ timeout: 5000 });
    expect(headings).not.toContain("Not ready yet. Try again in a moment.");
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  });

  test("a check slower than 5 s shows not ready, and its late answer still brings the Join button", async ({ page }) => {
    await goToStart(page);
    const link = await slowCheck(page, 6000);
    await page.goto(link);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not ready yet. Try again in a moment.", { timeout: 5500 });
    await expect(page.getByRole("button", { name: "Join this chat" })).toBeVisible({ timeout: 5000 });
  });

  test("a rate-limited check says so instead of not ready", async ({ page }) => {
    await goToStart(page);
    const { link } = makeInvite();
    await page.route("**/v1/chats/availability", (route) =>
      route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ code: "RATE_LIMITED" }) }),
    );
    await page.goto(link);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Too many tries. Wait a minute, then try again.");
    await expect(page.getByRole("button", { name: "Join this chat" })).toHaveCount(0);
  });

  test("a bundle that doesn't match the link's commitment is refused", async ({ page }) => {
    await goToStart(page);
    const { code, link } = makeInvite();
    await mockChatAvailability(page, "waiting", makeInvite(code).bundle);
    const sockets: string[] = [];
    page.on("websocket", (ws) => sockets.push(ws.url()));
    await page.goto(link);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("This link is damaged.");
    await expect(page.getByText("Ask whoever sent it to copy the whole link again.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Join this chat" })).toHaveCount(0);
    expect(sockets).toEqual([]);
  });

  test("the invite page explains itself and shows the timer from the link, with no claim before the tap (UX-10)", async ({ page }) => {
    await goToStart(page);
    const { code, bundle, link } = makeInvite(randomChatId(), "4h");
    await mockChatAvailability(page, "waiting", bundle);
    const reqs: Array<{ url: string; type: string }> = [];
    page.on("request", (r) => reqs.push({ url: r.url(), type: r.resourceType() }));
    await page.goto(link);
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
    expect(reqs.some((r) => r.url.includes(code))).toBe(false);
    // An unknown timer in the fragment is not shown.
    await page.goto(link.replace(".4h.", ".forever."));
    await expect(page.getByText("Messages burn within 24 hours.")).toBeVisible();
  });

  test("each route has its own title, and focus moves to the new page's h1 (A11Y-7, WQ-14)", async ({ page }) => {
    await goToStart(page);
    await page.goto("/c");
    await expect(page).toHaveTitle("Join chat · BRNR");
    await page.getByRole("button", { name: "Start a new chat" }).click();
    await expect(page).toHaveURL("/");
    await expect(page).toHaveTitle("BRNR: burner chats for two");
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  });

  test("the invite page's privacy link opens the site's page in a new tab, leaving /c out of history (SEC-7)", async ({ page }) => {
    await goToStart(page);
    const { bundle, link } = makeInvite();
    await mockChatAvailability(page, "waiting", bundle);
    await page.goto(link);
    const a = page.getByRole("link", { name: "How BRNR handles your data" });
    await expect(a).toHaveAttribute("href", "https://brnr.ashwinsathian.com/privacy");
    await expect(a).toHaveAttribute("target", "_blank");
    await expect(a).toHaveAttribute("rel", "noopener noreferrer");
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
