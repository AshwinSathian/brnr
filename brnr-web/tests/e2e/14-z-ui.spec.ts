import { test, expect, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { PREFS_KEY, goToChat } from "./helpers";

// Re-audit 2026-11-07 (ux.md, a11y.md): the chat UI fixes. The first group runs on the mocked
// API; the second needs real sockets (the local test stack, as 09-lifecycle).

/** An Enter keydown as an IME sends it when a candidate is confirmed. */
const composingEnter = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) =>
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true, cancelable: true })),
  );

test.describe("mocked chat", () => {
  test("an IME's Enter confirms the candidate and sends nothing; a plain Enter sends (ZUX-1)", async ({ page }) => {
    await goToChat(page);
    const input = page.getByLabel("Message input");
    await input.fill("にほんご");
    await composingEnter(page, '[aria-label="Message input"]');
    await expect(input).toHaveValue("にほんご");
    await expect(page.locator(".bubble")).toHaveCount(0);
    // A plain Enter sends where the pointer is fine; on touch it is a new line (S3).
    const fine = await page.evaluate(() => matchMedia("(pointer: fine)").matches);
    await input.press("Enter");
    if (!fine) return expect(page.locator(".bubble")).toHaveCount(0);
    await expect(page.locator(".bubble")).toHaveCount(1);
    await expect(input).toHaveValue("");
  });

  test("the nickname field ignores an IME's Enter (ZUX-1)", async ({ page }) => {
    await goToChat(page);
    await page.getByRole("button", { name: "More options" }).click();
    await page.getByRole("menuitem", { name: "Settings" }).click();
    const nick = page.getByRole("textbox", { name: "Nickname" });
    await nick.fill("ゆき");
    await nick.focus();
    await composingEnter(page, ".settings input.field");
    await expect(nick).toBeFocused(); // a real Enter saves and leaves the field
  });

  test("one red item ends the chat, and offline its dialog is titled for what it does (ZUX-5, ZA11Y-9)", async ({ page }) => {
    await goToChat(page);
    await page.getByRole("button", { name: "More options" }).click();
    const menu = page.getByRole("menu", { name: "More options" });
    await expect(menu.getByRole("menuitem", { name: "Block chat" })).toHaveCount(0);
    await menu.getByRole("menuitem", { name: "Wipe chat" }).click();
    // Not connected here: the dialog can only clear this screen.
    const dialog = page.getByRole("dialog", { name: "Clear this screen?" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Clear this screen" })).toBeVisible();
  });

  test("the header chips have a visible boundary (ZA11Y-8)", async ({ page }) => {
    // Under mocks no hello arrives, so no chip renders: check the rule on a stand-in.
    await goToChat(page);
    const style = await page.evaluate(() => {
      const b = document.createElement("button");
      b.className = "chip-btn";
      document.body.append(b);
      const s = getComputedStyle(b);
      return [s.borderTopStyle, s.borderTopWidth];
    });
    expect(style).toEqual(["solid", "1px"]);
  });
});

test.describe("real sockets", () => {
  test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");

  const status = (p: Page) => p.locator(".chat-header-phase");
  let ipSeq = 0;

  async function openPage(browser: Browser, opts: BrowserContextOptions = {}): Promise<Page> {
    const ip = `10.14.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;
    const ctx = await browser.newContext({ ...opts, extraHTTPHeaders: { "cf-connecting-ip": ip } });
    await ctx.addInitScript((key: string) => {
      localStorage.setItem(key, JSON.stringify({ themeMode: "dark", showReadReceipts: true }));
    }, PREFS_KEY);
    return ctx.newPage();
  }

  async function startPair(browser: Browser, ttl?: string, opts?: BrowserContextOptions): Promise<[Page, Page]> {
    const p1 = await openPage(browser, opts);
    await p1.goto("/");
    if (ttl) {
      await p1.getByRole("button", { name: "Change" }).click();
      await p1.getByRole("radio", { name: ttl, exact: true }).check();
    }
    await p1.getByRole("button", { name: "Start a chat" }).click();
    await expect(status(p1)).toHaveText("Waiting for them to join", { timeout: 15_000 });
    const code = (await p1.locator(".chat-header-code").textContent())!.replace(/\s/g, "");
    const p2 = await openPage(browser);
    await p2.goto(`/c#${code}`);
    await p2.getByRole("button", { name: "Join this chat" }).click();
    await expect(status(p1)).toHaveText("Encrypted", { timeout: 15_000 });
    await expect(status(p2)).toHaveText("Encrypted", { timeout: 15_000 });
    return [p1, p2];
  }

  async function send(from: Page, to: Page, text: string) {
    await from.getByLabel("Message input").fill(text);
    await from.getByRole("button", { name: "Send message" }).click();
    await expect(to.getByText(text)).toBeVisible({ timeout: 10_000 });
  }

  test.afterEach(async ({ browser }) => {
    for (const c of browser.contexts()) await c.close();
  });

  test("the log: a new message adds one child, the joined row stays the same node, the menu is outside (ZA11Y-1, ZA11Y-2)", async ({ browser }) => {
    const [p1, p2] = await startPair(browser);
    await send(p2, p1, "first from the joiner");
    await p1.evaluate(() => {
      const w = window as unknown as { __added: number; __joined: Element | null };
      w.__added = 0;
      w.__joined = document.querySelector(".joined-row");
      new MutationObserver((ms) => ms.forEach((m) => (w.__added += m.addedNodes.length))).observe(document.querySelector(".msg-list")!, { childList: true });
    });
    await send(p2, p1, "second from the joiner");
    expect(await p1.evaluate(() => (window as unknown as { __added: number }).__added)).toBe(1);
    expect(await p1.evaluate(() => (window as unknown as { __joined: Element | null }).__joined === document.querySelector(".joined-row"))).toBe(true);

    // The actions button says which message it is for; the menu it opens is not in the log.
    const actions = p1.getByRole("button", { name: "Message actions" }).last();
    await expect(actions).toHaveAccessibleDescription("second from the joiner");
    await actions.press("Enter"); // on touch the button sits under the bubble: hold opens the bar
    await expect(p1.getByRole("menu", { name: "Message actions" })).toBeVisible();
    expect(await p1.evaluate(() => !!document.getElementById("message-actions")?.closest('[role="log"]'))).toBe(false);
  });

  test("after pairing the header has no Share; the burn glyph is a timer, once per run, and its words say the day (ZUX-4, ZUX-7, ZA11Y-4)", async ({ browser }) => {
    const [p1, p2] = await startPair(browser); // 24 hours: every message burns tomorrow
    await expect(p1.getByRole("button", { name: "Share chat" })).toHaveCount(0);
    await send(p1, p2, "one");
    await send(p1, p2, "two");
    // Two messages in one run: one glyph, on the last.
    await expect(p1.locator(".burn-glyph")).toHaveCount(1);
    await expect(p1.locator(".msg-mine").last().locator(".burn-glyph")).toHaveCount(1);
    await expect(p1.locator(".burn-glyph").first()).toContainText(/Burns (from )?tomorrow at \d/);
    // A ring (a track and what's left), square, not bars in a row (UX overhaul S5).
    const ring = p1.locator(".burn-glyph .burn-ring");
    await expect(ring.locator("circle")).toHaveCount(2);
    const box = (await ring.boundingBox())!;
    expect(Math.round(box.width)).toBe(Math.round(box.height));
  });

  test("view once: the revealed text takes focus, and the burn leaves focus on a control (ZA11Y-3)", async ({ browser }) => {
    const [p1, p2] = await startPair(browser);
    await send(p1, p2, "a normal one");
    await p1.getByRole("button", { name: "View once" }).click();
    await p1.getByLabel("Message input").fill("read me once");
    await p1.getByRole("button", { name: "Send message" }).click();
    const reveal = p2.getByRole("button", { name: /Show message/ });
    await expect(reveal).toBeVisible({ timeout: 10_000 });
    await reveal.focus();
    await reveal.press("Enter");
    await expect.poll(() => p2.evaluate(() => document.activeElement?.classList.contains("bubble"))).toBe(true);
    // No focus rings (owner, 2026-11-07): focus sits on the revealed bubble, unringed.
    expect(await p2.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).toBe("none");
    await expect(p2.getByText("read me once")).toHaveCount(0, { timeout: 5_000 });
    const active = await p2.evaluate(() => [document.activeElement?.tagName, document.activeElement?.getAttribute("aria-label")]);
    expect(active[0]).not.toBe("BODY");
    expect(["Message actions", "Message input"]).toContain(active[1]);
  });

  test("touch: the New messages pill steps aside while a message is selected (ZUX-2)", async ({ browser }) => {
    const [p1, p2] = await startPair(browser, undefined, { viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });
    for (let i = 0; i < 14; i++) await send(p2, p1, `filler ${i}`);
    await p1.locator(".chat-log").evaluate((el) => el.scrollTo({ top: 0 }));
    await send(p2, p1, "the new one");
    const pill = p1.getByRole("button", { name: "New messages" });
    await expect(pill).toBeVisible();
    await p1.getByText("filler 0", { exact: true }).tap();
    await expect(p1.getByRole("group", { name: /^Actions for:/ })).toBeVisible();
    await expect(pill).toHaveCount(0);
    // The bar's first button keeps focus after the tap (ZA11Y-7).
    await expect(p1.getByRole("group", { name: /^Actions for:/ }).getByRole("button").first()).toBeFocused();
    await p1.getByRole("button", { name: "Done" }).tap();
    await expect(pill).toBeVisible();
  });
});
