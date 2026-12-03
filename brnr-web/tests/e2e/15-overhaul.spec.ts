import { test, expect, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { bodyRgb, goToChat, goToStart, PREFS_KEY } from "./helpers";

// UX overhaul (docs/plans/web-ux-overhaul/PLAN.md). Tags pick a slice's checks: @foundation,
// @log, @bubble, @burn, @header, @rail, @start, @overlay. Mocked tests run anywhere; the
// "real sockets" groups need the local stack (E2E_LOCAL_STACK=1).

/** Appends a stand-in element with these classes and reads one computed style from it. */
async function styleOf(page: Page, html: string, selector: string, prop: string): Promise<string> {
  return page.evaluate(
    ([h, sel, p]) => {
      const host = document.createElement("div");
      host.innerHTML = h!;
      document.body.append(host);
      const v = getComputedStyle(host.querySelector(sel!)!).getPropertyValue(p!);
      host.remove();
      return v;
    },
    [html, selector, prop],
  );
}

test.describe("@foundation motion and press", () => {
  test("reduced motion keeps the designed fallbacks, not a global kill", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await goToStart(page);
    // Spinners still wait a second before showing.
    expect(await styleOf(page, '<span class="spinner"></span>', ".spinner", "animation-delay")).toContain("1s");
    // A burning bubble fades over a visible time instead of vanishing.
    const burn = await styleOf(
      page,
      '<ol><li class="msg msg-burning"><div class="bubble bubble-mine">x</div></li></ol>',
      ".bubble",
      "animation-duration",
    );
    expect(parseFloat(burn) * (burn.endsWith("ms") ? 1 : 1000)).toBeGreaterThanOrEqual(100);
  });

  test("a pressed button visibly presses", async ({ page }) => {
    await goToStart(page);
    const btn = page.getByRole("button", { name: "Start a chat" });
    // Hold the button down without releasing: :active applies.
    await page.route("**/v1/chats", () => undefined); // never answers, so no navigation
    const box = (await btn.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect.poll(() => btn.evaluate((el) => getComputedStyle(el).scale)).not.toBe("none");
    await page.mouse.up();
  });

  test("hover tints apply only where hover is real", async ({ page }) => {
    await goToChat(page);
    const unguarded = await page.evaluate(() => {
      const out: string[] = [];
      const walk = (rules: CSSRuleList, inHover: boolean) => {
        for (const r of rules) {
          if (r instanceof CSSMediaRule) walk(r.cssRules, inHover || /hover:\s*hover/.test(r.conditionText));
          else if (r instanceof CSSStyleRule && /:hover/.test(r.selectorText) && !inHover) out.push(r.selectorText);
        }
      };
      for (const s of document.styleSheets) walk(s.cssRules, false);
      return out;
    });
    expect(unguarded).toEqual([]);
  });

  test("the light theme is a neutral paper", async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: "light" });
    const page = await ctx.newPage();
    await page.goto("/");
    const [r = 0, , b = 0] = (await bodyRgb(page)).match(/\d+/g)!.map(Number);
    expect(r - b).toBeLessThanOrEqual(6);
    await ctx.close();
  });
});

// ── Real sockets ────────────────────────────────────────────────────────────
// Each context sends its own CF-Connecting-IP, so the test API's per-IP budgets don't run out.
let ipSeq = 0;
async function openPage(browser: Browser, opts: BrowserContextOptions = {}): Promise<Page> {
  const ip = `10.15.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;
  const ctx = await browser.newContext({ ...opts, extraHTTPHeaders: { "cf-connecting-ip": ip } });
  await ctx.addInitScript((key: string) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ themeMode: "dark", showReadReceipts: true }));
  }, PREFS_KEY);
  return ctx.newPage();
}

/** A creator and a joiner, both connected; `data-phase` on the chat page is the stable hook. */
async function pair(browser: Browser, opts: BrowserContextOptions = {}): Promise<[Page, Page]> {
  const p1 = await openPage(browser, opts);
  await p1.goto("/");
  await p1.getByRole("button", { name: "Start a chat" }).click();
  await expect(p1.locator(".chat-page")).toHaveAttribute("data-phase", "waiting", { timeout: 15_000 });
  const code = (await p1.locator("[data-code]").first().textContent())!.replace(/\s/g, "");
  const p2 = await openPage(browser, opts);
  await p2.goto(`/c#${code}`);
  await p2.getByRole("button", { name: "Join this chat" }).click();
  for (const p of [p1, p2]) await expect(p.locator(".chat-page")).toHaveAttribute("data-phase", "paired", { timeout: 15_000 });
  return [p1, p2];
}

async function send(from: Page, to: Page, text: string) {
  await from.getByLabel("Message input").fill(text);
  await from.getByRole("button", { name: "Send message" }).click();
  await expect(to.locator(".msg-text").filter({ hasText: text.split("\n")[0] }).last()).toBeVisible({ timeout: 10_000 });
}

/** Pixels between the log's bottom edge and its scrolled position (0 = pinned). */
const gapToBottom = (p: Page) =>
  p.locator(".chat-log").evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));

/** Whether the newest message's bottom edge is inside the log's visible box. */
const lastVisible = (p: Page) =>
  p.locator(".chat-log").evaluate((el) => {
    const items = el.querySelectorAll(".msg");
    const last = items[items.length - 1];
    if (!last) return false;
    const a = last.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    return a.bottom <= b.bottom + 1 && a.top >= b.top - 1;
  });

test.describe("@log the log stays with the conversation", () => {
  test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");
  test.afterEach(async ({ browser }) => {
    for (const c of browser.contexts()) await c.close();
  });

  test("pinned through typing and a growing composer; first paint lands at the bottom", async ({ browser }) => {
    const [p1, p2] = await pair(browser, { viewport: { width: 390, height: 700 } });
    // Few, tall messages: typing events are limited to 20 per 10 s per sender.
    for (let i = 0; i < 7; i++) await send(p2, p1, `message ${i}\nsecond line\nthird line\nfourth line`);
    await expect.poll(() => gapToBottom(p1)).toBeLessThanOrEqual(2);
    // They type: the indicator takes room, the newest line stays in view.
    await p2.getByLabel("Message input").fill("typing…");
    await expect(p1.getByText("They're typing")).toBeVisible();
    await expect.poll(() => lastVisible(p1)).toBe(true);
    // Our composer grows to four lines: still in view.
    await p1.getByLabel("Message input").fill("a\nb\nc\nd");
    await expect.poll(() => lastVisible(p1)).toBe(true);
    // A reload lands at the bottom at once, without scrolling through the history.
    await p1.getByLabel("Message input").fill("");
    await p1.reload();
    await p1.locator(".msg").last().waitFor();
    expect(await gapToBottom(p1)).toBeLessThanOrEqual(2);
  });

  test("a reader scrolled up keeps their place and gets the pill above the composer; own send goes down", async ({ browser }) => {
    const [p1, p2] = await pair(browser, { viewport: { width: 390, height: 700 } });
    for (let i = 0; i < 20; i++) await send(p2, p1, `older ${i}`);
    // A reader reaching up (a wheel or a drag) unpins at once; then the log goes to the top.
    await p1.locator(".chat-log").evaluate((el) => {
      el.dispatchEvent(new WheelEvent("wheel", { deltaY: -400 }));
      el.scrollTop = 0;
    });
    const before = await p1.locator(".chat-log").evaluate((el) => el.scrollTop);
    await send(p2, p1, "while you read");
    expect(Math.abs((await p1.locator(".chat-log").evaluate((el) => el.scrollTop)) - before)).toBeLessThanOrEqual(2);
    const pill = p1.getByRole("button", { name: "New messages" });
    await expect(pill).toBeVisible();
    const pillBox = (await pill.boundingBox())!;
    const composerBox = (await p1.locator(".composer").boundingBox())!;
    expect(pillBox.y + pillBox.height).toBeLessThanOrEqual(composerBox.y);
    await send(p1, p2, "my reply");
    await expect.poll(() => gapToBottom(p1)).toBeLessThanOrEqual(2);
  });
});
