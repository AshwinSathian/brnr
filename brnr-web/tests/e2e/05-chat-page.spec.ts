import { test, expect } from "@playwright/test";
import { chatAction, goToChat } from "./helpers";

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
          const r = indexedDB.open("brnr-seats-3");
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

  // The link waits for the server to hold the chat's keys, which a mocked chat never does.
  test("no Share in the header until there is a link to share", async ({ page }) => {
    await expect(page.locator(".chat-header")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Share/ })).toHaveCount(0);
  });

  test("More options button accessible below the rail's width", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(
      page.getByRole("button", { name: "More options" })
    ).toBeVisible({ timeout: 5000 });
  });

  test("No horizontal overflow on chat page", async ({ page }) => {
    const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
    const viewportWidth = page.viewportSize()!.width;
    expect(bodyWidth).toBeLessThanOrEqual(viewportWidth + 2);
  });

  test("View once is off until the contact joins, and says why when pressed (D8, A11Y-15)", async ({ page }) => {
    const btn = page.getByRole("button", { name: "View once" });
    await expect(btn).toHaveAttribute("aria-disabled", "true");
    await expect(btn).toHaveAccessibleDescription("View once works after they join.");
    await btn.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("View once works after they join.", { exact: true }).last()).toBeVisible();
    await expect(btn).toHaveAttribute("aria-pressed", "false");
  });

  test("discreet mode blurs message text until hovered; Esc twice leaves no code behind (O6, UX-17)", async ({ page }) => {
    await chatAction(page, "Settings", "click");
    await page.getByRole("switch", { name: "Discreet mode" }).check();
    await page.keyboard.press("Escape");
    // The sheet animates out; the page is inert until it has gone.
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeHidden();
    await page.getByLabel("Message input").fill("secret words");
    await page.getByRole("button", { name: "Send message" }).click();
    const text = page.locator(".msg-text", { hasText: "secret words" });
    await expect(text).toHaveCSS("filter", /blur/);
    // Hover where hover is real; on touch a tap selects the message, which reveals it.
    if (await page.evaluate(() => matchMedia("(hover: hover)").matches)) await text.hover();
    else await text.tap();
    await expect(text).toHaveCSS("filter", "none");
    await page.mouse.move(0, 0);
    // Hidden tab: the whole app blurs.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.locator("#root")).toHaveCSS("filter", /blur/);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await page.getByLabel("Message input").focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    // A blank page with no title (ZUX-6); Back can't bring the chat up again.
    await expect(page).toHaveURL("about:blank");
    expect(await page.title()).toBe("");
    await page.goBack().catch(() => undefined);
    expect(page.url()).not.toContain("/chat");
    await page.goto("/");
    expect(await page.evaluate(() => sessionStorage.getItem("brnr.chat"))).toBeNull();
    expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain(chatId);
  });
});
