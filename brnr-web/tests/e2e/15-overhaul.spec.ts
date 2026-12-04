import { test, expect, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { bodyRgb, chatAction, copyInviteLink, goToChat, goToStart, makeInvite, mockChatAvailability, PREFS_KEY, settle } from "./helpers";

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
  const link = await copyInviteLink(p1);
  const p2 = await openPage(browser, opts);
  await p2.goto(link);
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

test.describe("@bubble bubble content and state", () => {
  test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");
  test.afterEach(async ({ browser }) => {
    for (const c of browser.contexts()) await c.close();
  });

  test("runs, emoji, links, receipts, typing and the armed field", async ({ browser }) => {
    const [p1, p2] = await pair(browser, { viewport: { width: 1280, height: 800 } });
    // A run: one timestamp, bubbles close together, and the hover action takes no row.
    for (const t of ["run one", "run two", "run three"]) await send(p1, p2, t);
    const run = p2.locator("li.msg-theirs");
    await expect(run).toHaveCount(3);
    await expect(p2.locator("li.msg-theirs .msg-meta")).toHaveCount(1);
    // Measured at rest, after the enter motion's scale.
    await settle(p2);
    const boxes = await run.locator(".bubble").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
    for (let i = 1; i < boxes.length; i++) expect(boxes[i]!.top - boxes[i - 1]!.bottom).toBeLessThanOrEqual(4);
    // Only the run's last bubble has the tail on the sender's side.
    const corners = await run.locator(".bubble").evaluateAll((els) => els.map((e) => getComputedStyle(e).borderEndStartRadius));
    expect(corners).toEqual(["6px", "6px", "6px"]);
    const tops = await run.locator(".bubble").evaluateAll((els) => els.map((e) => getComputedStyle(e).borderStartStartRadius));
    expect(tops).toEqual(["20px", "6px", "6px"]);

    // Emoji alone are large and bare; links open safely in a new tab, trailing dot left as text.
    await send(p1, p2, "🔥🔥");
    const emoji = p2.locator(".bubble[data-emoji]").last();
    await expect(emoji).toBeVisible();
    expect(parseFloat(await emoji.evaluate((e) => getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(32);
    await send(p1, p2, "see https://example.com/x.");
    const link = p2.locator('.msg-text a[href="https://example.com/x"]');
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(link).toHaveText("https://example.com/x");

    // Receipts: what they read counts for everything of ours before it, in every run.
    await send(p2, p1, "a reply");
    await send(p1, p2, "after the reply");
    await expect(p1.locator(".msg-mine .receipt")).not.toHaveCount(0);
    await expect.poll(async () => (await p1.locator(".msg-mine .receipt").allTextContents()).every((t) => t.includes("Seen")), { timeout: 10_000 }).toBe(true);

    // Typing sits in the log after the newest message; the words stay in a status region.
    await p2.getByLabel("Message input").fill("typing…");
    const dots = p1.locator(".chat-log .typing");
    await expect(dots).toBeVisible();
    expect(await dots.evaluate((d) => {
      const last = [...document.querySelectorAll(".chat-log .msg:not(.typing-row)")].at(-1)!;
      return !!(last.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);
    await expect(p1.locator(".typing-status")).toHaveText("They're typing");
    await p2.getByLabel("Message input").fill("");

    // Arming view once changes the field itself.
    const field = p1.locator(".composer-field");
    const before = await field.evaluate((e) => getComputedStyle(e).borderColor);
    await p1.getByRole("button", { name: "View once" }).click();
    await expect(field).toHaveAttribute("data-armed", "true");
    expect(await field.evaluate((e) => getComputedStyle(e).borderColor)).not.toBe(before);
  });

  test("view once: the sender sees Opened without the text; the receiver keeps an ash line in place", async ({ browser }) => {
    const [p1, p2] = await pair(browser, { viewport: { width: 390, height: 700 } });
    await p1.getByRole("button", { name: "View once" }).click();
    await p1.getByLabel("Message input").fill("secret words");
    await p1.getByRole("button", { name: "Send message" }).click();
    await send(p1, p2, "after it");
    const after = p2.locator(".msg-text").filter({ hasText: "after it" });
    await p2.getByRole("button", { name: /Show message/ }).click();
    await expect(p2.getByText("secret words")).toBeVisible();
    const y0 = (await after.boundingBox())!.y;
    await expect(p2.getByText("View once · burned")).toBeVisible({ timeout: 5_000 });
    expect(Math.abs((await after.boundingBox())!.y - y0)).toBeLessThanOrEqual(4);
    expect(await p2.content()).not.toContain("secret words");
    await expect(p2.getByText("View-once message burned")).toHaveCount(0);
    await expect(p1.getByText("Opened · burned")).toBeVisible({ timeout: 10_000 });
    expect(await p1.content()).not.toContain("secret words");
  });

  test("Enter sends on a fine pointer, and a queued send looks pending", async ({ browser }) => {
    const p = await openPage(browser, { viewport: { width: 1280, height: 800 } });
    await p.goto("/");
    await p.getByRole("button", { name: "Start a chat" }).click();
    await expect(p.locator(".chat-page")).toHaveAttribute("data-phase", "waiting", { timeout: 15_000 });
    test.skip(!(await p.evaluate(() => matchMedia("(pointer: fine)").matches)), "Enter sends only where the pointer is fine");
    await p.getByLabel("Message input").fill("waits for them");
    await p.getByLabel("Message input").press("Enter");
    const item = p.locator("li.msg-mine").last();
    await expect(item).toHaveAttribute("data-pending", "true");
    // Pending is ash, not faded (loupe #1); the colours are checked in @start.
    expect(await item.locator(".bubble").evaluate((e) => getComputedStyle(e).opacity)).toBe("1");
  });

  test("on touch, Return is a newline", async ({ browser }) => {
    const p = await openPage(browser, { viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true });
    await p.goto("/");
    await p.getByRole("button", { name: "Start a chat" }).click();
    await expect(p.locator(".chat-page")).toHaveAttribute("data-phase", "waiting", { timeout: 15_000 });
    const input = p.getByLabel("Message input");
    await input.fill("one");
    await input.press("Enter");
    await input.pressSequentially("two");
    await expect(input).toHaveValue("one\ntwo");
    await expect(p.locator("li.msg-mine")).toHaveCount(0);
  });
});

/** Watches the log: for each message added, the CSS properties its enter transitions move. */
async function watchEnters(p: Page) {
  await p.evaluate(() => {
    const w = window as unknown as { __enters: string[][] };
    w.__enters = [];
    new MutationObserver((ms) => {
      for (const m of ms)
        for (const n of m.addedNodes)
          if (n instanceof HTMLElement && n.matches("li.msg:not(.msg-burning)"))
            requestAnimationFrame(() =>
              w.__enters.push(n.getAnimations().map((a) => (a as CSSTransition).transitionProperty ?? (a as CSSAnimation).animationName)),
            );
    }).observe(document.querySelector(".msg-list")!, { childList: true });
  });
}
const enters = (p: Page) => p.evaluate(() => (window as unknown as { __enters: string[][] }).__enters);

/** Deletes one of our own messages for both, then lets its 5 s Undo pass. */
async function deleteForBoth(p: Page, text: string | RegExp) {
  await p.locator(".msg-text").filter({ hasText: text }).click({ button: "right" });
  await p.getByRole("menuitem", { name: "Delete for both" }).click();
}

test.describe("@burn enter motion and the burn", () => {
  test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");
  test.afterEach(async ({ browser }) => {
    for (const c of browser.contexts()) await c.close();
  });

  test("a new message enters with travel; history on load doesn't move; reduced motion only fades", async ({ browser }) => {
    const [p1, p2] = await pair(browser, { viewport: { width: 1280, height: 800 } });
    await send(p1, p2, "first");
    await watchEnters(p2);
    await send(p1, p2, "arrives moving");
    await expect.poll(() => enters(p2)).toHaveLength(1);
    expect((await enters(p2))[0]).toEqual(expect.arrayContaining(["translate", "opacity"]));
    // Our own send enters too, from our side.
    await watchEnters(p1);
    await send(p1, p2, "mine moves");
    await expect.poll(() => enters(p1)).toHaveLength(1);
    expect((await enters(p1))[0]).toContain("translate");
    // A reload paints the history still.
    await p2.reload();
    await p2.locator(".msg").last().waitFor();
    expect(await p2.evaluate(() => document.querySelectorAll(".msg-list .msg").length)).toBeGreaterThanOrEqual(3);
    expect(await p2.evaluate(() => [...document.querySelectorAll(".msg-list .msg")].flatMap((e) => e.getAnimations()).length)).toBe(0);
    // Reduced motion: an arrival fades in place.
    await p2.emulateMedia({ reducedMotion: "reduce" });
    await watchEnters(p2);
    await send(p1, p2, "calm arrival");
    await expect.poll(() => enters(p2)).toHaveLength(1);
    expect((await enters(p2))[0]).not.toContain("translate");
  });

  test("a leaving message dissolves through a ragged ember line; reduced motion fades", async ({ browser }) => {
    const [p1, p2] = await pair(browser, { viewport: { width: 1280, height: 800 } });
    for (const t of ["to ash", "fades"]) await send(p1, p2, t);
    const ghostMask = (p: Page) =>
      p.evaluate(
        () =>
          new Promise<string>((resolve) => {
            new MutationObserver((_ms, o) => {
              const g = document.querySelector(".msg-burning .bubble");
              if (!g) return;
              o.disconnect();
              resolve(getComputedStyle(g).maskImage);
            }).observe(document.querySelector(".msg-list")!, { childList: true, subtree: true });
          }),
      );
    let mask = ghostMask(p1);
    await deleteForBoth(p1, "to ash");
    // Three layers: solid above, a noise band, and the line below it.
    const layers = await mask;
    expect(layers.match(/gradient\(/g)?.length).toBe(2);
    expect(layers).toMatch(/^linear-gradient\(.*\), url\(.*\), linear-gradient\(/);
    await p1.emulateMedia({ reducedMotion: "reduce" });
    mask = ghostMask(p1);
    await deleteForBoth(p1, "fades");
    expect(await mask).toBe("none");
  });

  test("a reader's place holds while messages above them burn", async ({ browser }) => {
    const [p1, p2] = await pair(browser, { viewport: { width: 390, height: 700 } });
    // Two lines each, so the log is tall enough for the reader to sit mid-way, not at the bottom.
    for (let i = 0; i < 16; i++) await send(p1, p2, `line ${i}\nand more`);
    // The reader sits mid-log: line 6 near the top of the view.
    await p2.locator(".chat-log").evaluate((el) => {
      el.dispatchEvent(new WheelEvent("wheel", { deltaY: -400 }));
      const target = [...el.querySelectorAll(".msg-text")].find((t) => t.textContent?.startsWith("line 6\n"))!;
      el.scrollTop += target.getBoundingClientRect().top - el.getBoundingClientRect().top - 40;
    });
    const anchor = p2.locator(".msg-text").filter({ hasText: /^line 9\n/ });
    // Mid-log for real: well away from the bottom.
    expect(await gapToBottom(p2)).toBeGreaterThan(100); // past the 48 px pin slack
    const y0 = (await anchor.boundingBox())!.y;
    await deleteForBoth(p1, /^line 2\n/);
    await deleteForBoth(p1, /^line 3\n/);
    await expect(p2.locator(".msg-text").filter({ hasText: /^line 3\n/ })).toHaveCount(0, { timeout: 12_000 });
    await expect(p2.locator(".msg-burning")).toHaveCount(0, { timeout: 3_000 });
    expect(Math.abs((await anchor.boundingBox())!.y - y0)).toBeLessThanOrEqual(2);
  });
});

test.describe("@header header, fuse, log events, leaving", () => {
  test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");
  test.afterEach(async ({ browser }) => {
    for (const c of browser.contexts()) await c.close();
  });

  test("one row at 390 with the fuse; trust is reachable; verifying writes a line in the log", async ({ browser }) => {
    const [p1, p2] = await pair(browser, { viewport: { width: 390, height: 700 } });
    await send(p2, p1, "hello");
    const header = p1.locator(".chat-header");
    expect((await header.boundingBox())!.height).toBeLessThanOrEqual(64);
    // The chat's life as a line: nearly whole at the start of a 24 h chat.
    const fuse = p1.locator(".chat-header .fuse");
    await expect(fuse).toBeVisible();
    const left = Number(await fuse.evaluate((e) => getComputedStyle(e).getPropertyValue("--left")));
    expect(left).toBeGreaterThan(0.95);
    expect(left).toBeLessThanOrEqual(1);
    await expect(p1.locator(".chat-header-phase")).toHaveText("Encrypted");
    // Safety: one button in the header, its state in its name; no chip.
    const safety = header.getByRole("button", { name: "Safety number: not verified" });
    await expect(safety).toBeVisible();
    await safety.click();
    await p1.getByRole("button", { name: "They match. Mark verified." }).click();
    await p1.keyboard.press("Escape");
    await expect(header.getByRole("button", { name: "Safety number: verified by you" })).toBeVisible();
    await expect(p1.locator(".log-event").filter({ hasText: "You verified their safety number" })).toBeVisible();
    // Their side doesn't learn it.
    await expect(p2.locator(".log-event").filter({ hasText: "verified" })).toHaveCount(0);
  });

  test("they leave: a line in the log and the composer offers Wipe now or a new chat; the leaver sees You left", async ({ browser }) => {
    const [p1, p2] = await pair(browser, { viewport: { width: 390, height: 700 } });
    await send(p1, p2, "bye?");
    await chatAction(p2, "Leave chat", "click");
    await p2.getByRole("dialog", { name: "Leave this chat?" }).getByRole("button", { name: "Leave chat" }).click();
    await expect(p2.getByRole("heading", { name: "You left the chat." })).toBeVisible({ timeout: 10_000 });
    await expect(p2.getByRole("button", { name: "Start a new chat" })).toBeVisible();

    await expect(p1.locator(".log-event").filter({ hasText: "They left the chat" })).toBeVisible({ timeout: 10_000 });
    await expect(p1.getByLabel("Message input")).toHaveCount(0);
    const bar = p1.getByRole("group", { name: "They left" });
    await expect(bar.getByRole("button", { name: "Start a new chat" })).toBeVisible();
    await bar.getByRole("button", { name: "Wipe now" }).click();
    await expect(p1.getByRole("dialog", { name: "Wipe this chat?" })).toBeVisible();
  });

  test("the burn glyph is a ring that empties by step", async ({ browser }) => {
    const [p1, p2] = await pair(browser, { viewport: { width: 390, height: 700 } });
    await send(p1, p2, "ring");
    const glyph = p1.locator(".msg-mine .burn-glyph").last();
    await expect(glyph.locator("svg circle")).toHaveCount(2);
    await expect(glyph).toHaveAttribute("data-step", "0");
  });
});

test.describe("@rail desktop rail", () => {
  // Waiting, the code card holds Copy code (the rail's copy steps aside). Safety number waits for
  // keys (loupe #11), which a mocked chat never has; @deferred checks it with real sockets.
  const ACTIONS = ["Copy code", "Quick exit", "Settings", "Report", "Leave chat", "Wipe chat"];

  test("at 1100px and wider the rail holds the facts and actions, each once, beside the log", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await goToChat(page);
    const rail = page.getByRole("complementary", { name: "Chat details" });
    await expect(rail).toBeVisible();
    const col = (await page.locator(".chat-column").boundingBox())!;
    const r = (await rail.boundingBox())!;
    expect(r.x).toBeGreaterThanOrEqual(col.x + col.width - 1);
    await expect(page.getByRole("button", { name: "More options" })).toBeHidden();
    for (const name of ACTIONS) await expect(page.getByRole("button", { name, exact: true }), name).toHaveCount(1);
    await expect(rail.getByText(/^[0-9a-z]{4} [0-9a-z]{4} [0-9a-z]{4}$/)).toBeVisible();
    // A dialog from the rail gives focus back to the rail's button.
    await rail.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(rail.getByRole("button", { name: "Settings" })).toBeFocused();
  });

  test("narrower, the actions stay in the ⋮ menu and there is no rail", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await goToChat(page);
    await expect(page.getByRole("complementary", { name: "Chat details" })).toBeHidden();
    await page.getByRole("button", { name: "More options" }).click();
    const menu = page.getByRole("menu", { name: "More options" });
    for (const name of ACTIONS) await expect(menu.getByRole("menuitem", { name, exact: true }), name).toHaveCount(1);
  });

  test.describe("real sockets", () => {
    test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");
    test.afterEach(async ({ browser }) => {
      for (const c of browser.contexts()) await c.close();
    });

    test("the rail tells the timer, the fuse and the safety state in words", async ({ browser }) => {
      const [p1] = await pair(browser, { viewport: { width: 1280, height: 800 } });
      const rail = p1.getByRole("complementary", { name: "Chat details" });
      await expect(rail.getByText(/^Ends in /)).toBeVisible();
      await expect(rail.locator(".fuse")).toBeVisible();
      await expect(rail.getByText("Not verified yet")).toBeVisible();
      await rail.getByRole("button", { name: "What burns" }).click();
      await expect(p1.getByRole("dialog", { name: "What happens when this chat burns?" })).toBeVisible();
    });

    test("after they leave, the rail stops offering a live chat; the footer owns Wipe now", async ({ browser }) => {
      const [p1, p2] = await pair(browser, { viewport: { width: 1280, height: 800 } });
      const rail = p1.getByRole("complementary", { name: "Chat details" });
      await expect(rail.getByRole("button", { name: "Safety number" })).toBeVisible();
      await p2.getByRole("complementary", { name: "Chat details" }).getByRole("button", { name: "Leave chat" }).click();
      await p2.getByRole("dialog", { name: "Leave this chat?" }).getByRole("button", { name: "Leave chat" }).click();
      await expect(rail.getByText("They left", { exact: true })).toBeVisible({ timeout: 10_000 });
      for (const name of ["Safety number", "Leave chat", "Wipe chat"]) await expect(rail.getByRole("button", { name })).toHaveCount(0);
      await expect(p1.getByRole("button", { name: "Wipe now" })).toHaveCount(1);
    });
  });
});

test.describe("@start start, waiting, invite, ended, privacy", () => {
  test("the timer is a fuse of four choices, inline: arrows move it and the sentence follows", async ({ page }) => {
    await goToStart(page);
    await expect(page.getByRole("button", { name: "Change" })).toHaveCount(0);
    const group = page.getByRole("group", { name: "Messages burn after" });
    await expect(group.getByRole("radio")).toHaveCount(4);
    await expect(group.getByRole("radio", { name: "24 hours" })).toBeChecked();
    const lit = () => group.locator(".fuse").evaluate((el) => getComputedStyle(el).getPropertyValue("--left").trim());
    expect(parseFloat(await lit())).toBe(0.75);
    await group.getByRole("radio", { name: "24 hours" }).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(group.getByRole("radio", { name: "4 hours", exact: true })).toBeChecked();
    await expect(page.getByText("Messages burn 4 hours after they're sent, or when the chat ends if that's sooner.")).toBeVisible();
    expect(parseFloat(await lit())).toBe(0.5);
  });

  test("a queued message is ash, not faded: its text keeps full contrast", async ({ page }) => {
    await goToStart(page);
    const html = '<ol><li class="msg" data-pending><div class="bubble bubble-mine">queued</div></li></ol>';
    expect(await styleOf(page, html, ".bubble", "opacity")).toBe("1");
    const ash = await styleOf(page, '<div class="bubble bubble-mine" style="background: var(--bubble-mine-3)">x</div>', ".bubble", "background-color");
    expect(await styleOf(page, html, ".bubble", "background-color")).toBe(ash);
  });

  test("privacy has a way back at the top", async ({ page }) => {
    await page.goto("/privacy");
    const back = page.getByRole("link", { name: "Back to BRNR" }).first();
    await expect(back).toBeInViewport();
    await back.click();
    await expect(page).toHaveURL(/\/$/);
  });

  test.describe("real sockets", () => {
    test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");
    test.afterEach(async ({ browser }) => {
      for (const c of browser.contexts()) await c.close();
    });

    test("waiting: the code shows once and nothing scrolls on a phone", async ({ browser }) => {
      const p1 = await openPage(browser, { viewport: { width: 390, height: 700 } });
      await p1.goto("/");
      await p1.getByRole("button", { name: "Start a chat" }).click();
      await expect(p1.locator(".chat-page")).toHaveAttribute("data-phase", "waiting", { timeout: 15_000 });
      await expect(p1.getByRole("button", { name: "Share link" })).toBeVisible(); // the link's row is in
      const code = (await p1.locator("[data-code]").first().textContent())!.trim();
      // Drawn once: the header's copy is for screen readers (a 1px box).
      const drawn = await p1.getByText(code, { exact: true }).evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 2).length);
      expect(drawn).toBe(1);
      await expect(p1.getByRole("heading", { level: 1 })).toHaveCount(1); // still the page's h1, for screen readers
      const log = p1.locator(".chat-log");
      expect(await log.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      await expect(p1.getByRole("button", { name: "Share link" })).toBeInViewport();
      // The card owns sharing while it shows; the header's share icon steps aside.
      await expect(p1.getByRole("button", { name: "Share chat" })).toBeHidden();
      // The timer chip still reads whole beside "Waiting for them to join" (loupe #2).
      const chip = p1.locator(".chip-btn");
      expect(await chip.evaluate((el) => [...el.querySelectorAll<HTMLElement>(".chip-wide, .chip-narrow")].filter((s) => s.offsetWidth > 1).every((s) => s.scrollWidth <= s.clientWidth))).toBe(true);
    });

    test("an invite for a chat that has two people says so before any Join; opening it twice takes no seat", async ({ browser }) => {
      const p1 = await openPage(browser);
      await p1.goto("/");
      await p1.getByRole("button", { name: "Start a chat" }).click();
      await expect(p1.locator(".chat-page")).toHaveAttribute("data-phase", "waiting", { timeout: 15_000 });
      const link = await copyInviteLink(p1);
      const p2 = await openPage(browser);
      await p2.goto(link);
      await expect(p2.getByRole("button", { name: "Join this chat" })).toBeVisible();
      await p2.goto("/");
      await p2.goto(link);
      await p2.getByRole("button", { name: "Join this chat" }).click();
      await expect(p1.locator(".chat-page")).toHaveAttribute("data-phase", "paired", { timeout: 15_000 });

      const p3 = await openPage(browser);
      await p3.goto(link);
      await expect(p3.getByRole("heading", { name: "This chat already has two people, or it has ended." })).toBeVisible();
      await expect(p3.getByRole("button", { name: "Join this chat" })).toHaveCount(0);
      await expect(p3.getByRole("button", { name: "Start a new chat" })).toBeVisible();
    });

    test("the ended screen carries the wordmark and one next step", async ({ browser }) => {
      const [, p2] = await pair(browser, { viewport: { width: 390, height: 700 } });
      await chatAction(p2, "Leave chat");
      await p2.getByRole("dialog", { name: "Leave this chat?" }).getByRole("button", { name: "Leave chat" }).click();
      await expect(p2.getByRole("heading", { name: "You left the chat." })).toBeVisible({ timeout: 10_000 });
      await expect(p2.locator(".wordmark")).toBeVisible();
      await expect(p2.getByRole("button")).toHaveCount(1);
    });
  });
});

test.describe("@overlay overlays and transitions", () => {
  test("a dialog closes at once but stays painted through its exit, and gives focus back", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await goToChat(page);
    await chatAction(page, "Settings");
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect(dialog).toBeVisible();
    await settle(page);
    // Escape, then one frame later: closed (the page takes keys), still leaving, still painted.
    const after = await page.evaluate(() => {
      const d = document.querySelector("dialog[open]") as HTMLDialogElement;
      d.dispatchEvent(new Event("cancel", { cancelable: true }));
      return new Promise<[boolean, boolean, boolean, boolean]>((r) =>
        requestAnimationFrame(() => {
          const input = document.querySelector<HTMLElement>('[aria-label="Message input"]')!;
          input.focus();
          r([d.open, "leaving" in d.dataset, d.checkVisibility(), document.activeElement === input]);
        }),
      );
    });
    // Without `overlay` (Safari) there is no exit: it is gone at once, and the page still takes keys.
    const exits = await page.evaluate(() => CSS.supports("overlay", "auto"));
    expect(after).toEqual(exits ? [false, true, true, true] : [false, false, false, true]);
    await expect(dialog).toBeHidden();
    await expect(page.locator("dialog[data-leaving]")).toHaveCount(0);
  });

  test("focus goes back to the opener when a dialog closes", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await goToChat(page);
    await chatAction(page, "Settings");
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "More options" })).toBeFocused();
  });

  test("on a phone, Settings and dialogs are sheets from the bottom edge", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 760 });
    await goToChat(page);
    await chatAction(page, "Settings");
    const sheet = page.getByRole("dialog", { name: "Settings" }).locator(".dialog-sheet");
    await settle(page);
    const box = (await sheet.boundingBox())!;
    expect(Math.round(box.y + box.height)).toBe(760);
    expect(Math.round(box.width)).toBe(390);
  });

  test("a menu animates out instead of vanishing", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await goToChat(page);
    await page.getByRole("button", { name: "More options" }).click();
    const menu = page.getByRole("menu", { name: "More options" });
    await expect(menu).toBeVisible();
    await settle(page);
    const running = await menu.evaluate((el: HTMLElement) => {
      el.hidePopover();
      return el.getAnimations().length;
    });
    // Without `overlay` (Safari) the menu simply goes.
    if (await page.evaluate(() => CSS.supports("overlay", "auto"))) expect(running).toBeGreaterThan(0);
    await expect(menu).toBeHidden();
  });

  test("route changes run as a view transition", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __vt: number };
      w.__vt = 0;
      const orig = document.startViewTransition?.bind(document);
      if (orig)
        document.startViewTransition = ((arg: Parameters<typeof orig>[0]) => {
          w.__vt++;
          return orig(arg);
        }) as typeof document.startViewTransition;
    });
    await goToChat(page);
    expect(await page.evaluate(() => (window as unknown as { __vt: number }).__vt)).toBeGreaterThan(0);
  });

  test("joining carries the invite's code up into the chat header", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __groups: string[] };
      w.__groups = [];
      const orig = document.startViewTransition?.bind(document);
      if (orig)
        document.startViewTransition = ((arg: Parameters<typeof orig>[0]) => {
          const t = orig(arg);
          void t.ready.then(() => {
            for (const a of document.getAnimations()) w.__groups.push((a.effect as KeyframeEffect | null)?.pseudoElement ?? "");
          });
          return t;
        }) as typeof document.startViewTransition;
    });
    await goToStart(page);
    const { bundle, link } = makeInvite("abcd2345efgh");
    await mockChatAvailability(page, "waiting", bundle);
    await page.goto(link);
    await page.getByRole("button", { name: "Join this chat" }).click();
    await expect(page).toHaveURL(/\/chat$/);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __groups: string[] }).__groups)).toContain("::view-transition-group(chat-code)");
  });

  test("Quick exit help names the keyboard only where there is one", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await goToChat(page);
    await chatAction(page, "Settings");
    const fine = await page.evaluate(() => matchMedia("(pointer: fine)").matches);
    const dialog = page.getByRole("dialog", { name: "Settings" });
    if (fine) await expect(dialog.getByText("press Esc twice", { exact: false })).toBeVisible();
    else await expect(dialog.getByText("choose Quick exit in the ⋮ menu", { exact: false })).toBeVisible();
  });

  test.describe("real sockets", () => {
    test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");
    test.afterEach(async ({ browser }) => {
      for (const c of browser.contexts()) await c.close();
    });

    test("the safety dialog leads with comparing; marking verified is the quieter step", async ({ browser }) => {
      const [p1] = await pair(browser, { viewport: { width: 390, height: 760 } });
      await p1.getByRole("button", { name: "Safety number: not verified" }).click();
      const dialog = p1.getByRole("dialog", { name: "Safety number" });
      await expect(dialog.locator(".btn-primary")).toHaveText(/Show QR|Scan their QR/);
      await expect(dialog.getByRole("button", { name: "They match. Mark verified." })).toHaveClass(/btn-secondary/);
      // The axe pass for this dialog lives here: it needs real keys (07's mocked chat has none).
      await settle(p1);
      const v = (await new AxeBuilder({ page: p1 }).analyze()).violations.map((x) => `${x.id}: ${x.nodes.map((n) => n.target.join(" ")).join(", ")}`);
      expect(v).toEqual([]);
    });
  });
});

// Follow-ups (docs/plans/ux-overhaul-followups/PLAN.md): @deferred is S1, @ended is S2.

/** An element's colour as sRGB bytes: an animated colour reads as oklab, a resting one as oklch. */
const colourOf = (l: import("@playwright/test").Locator) =>
  l.evaluate((el) => {
    const c = document.createElement("canvas").getContext("2d")!;
    c.fillStyle = getComputedStyle(el).color;
    c.fillRect(0, 0, 1, 1);
    return [...c.getImageData(0, 0, 1, 1).data].join(",");
  });
test.describe("@followup @deferred loupe #8, #10, #11", () => {
  test("narrower, the ⋮ menu offers no Safety number before there are keys", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await goToChat(page);
    await page.getByRole("button", { name: "More options" }).click();
    const menu = page.getByRole("menu", { name: "More options" });
    await expect(menu.getByRole("menuitem", { name: "Settings" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Safety number" })).toHaveCount(0);
  });

  test.describe("real sockets", () => {
    test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");
    test.afterEach(async ({ browser }) => {
      for (const c of browser.contexts()) await c.close();
    });

    test("#8 at 320×700 the waiting card never scrolls inside itself; the composer stays in view", async ({ browser }) => {
      const p1 = await openPage(browser, { viewport: { width: 320, height: 700 } });
      await p1.goto("/");
      await p1.getByRole("button", { name: "Start a chat" }).click();
      await expect(p1.locator(".chat-page")).toHaveAttribute("data-phase", "waiting", { timeout: 15_000 });
      const card = p1.locator(".code-card");
      await expect(card.getByRole("button", { name: "Copy link" })).toBeVisible(); // the link's row is in
      await settle(p1);
      await p1.screenshot({ path: "test-results/followup-320x700-waiting.png" });
      expect(await card.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      await expect(card.getByText(/first person to join/)).toBeInViewport({ ratio: 1 });
      await expect(p1.getByLabel("Message input")).toBeInViewport({ ratio: 1 });
      // With the QR open too.
      await card.getByRole("button", { name: "Show QR code" }).click();
      await settle(p1);
      expect(await card.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      await expect(p1.getByLabel("Message input")).toBeInViewport({ ratio: 1 });
      // The header already says it's waiting; the card doesn't say it again.
      await expect(p1.getByText("Waiting for them to join", { exact: true })).toHaveCount(1);
    });

    test("#10 the timer chip takes a 44 px tall tap and still ellipsizes; the code above isn't covered", async ({ browser }) => {
      const p1 = await openPage(browser, { viewport: { width: 320, height: 700 } });
      await p1.goto("/");
      await p1.getByRole("button", { name: "Start a chat" }).click();
      await expect(p1.locator(".chat-page")).toHaveAttribute("data-phase", "waiting", { timeout: 15_000 });
      await settle(p1); // hit-testing during the route's view transition finds its snapshot
      const chip = p1.locator(".chip-btn");
      const hit = await chip.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        let n = 0;
        for (let y = r.top - 30; y < r.bottom + 30; y++) if (document.elementFromPoint(x, y)?.closest(".chip-btn") === el) n++;
        return n;
      });
      expect(hit).toBeGreaterThanOrEqual(44);
      expect(await chip.evaluate((el) => getComputedStyle(el).overflow)).toBe("visible");
      const clip = await chip.evaluate((el) =>
        [...el.querySelectorAll<HTMLElement>(".chip-wide, .chip-narrow")].filter((s) => s.offsetWidth > 1).map((s) => getComputedStyle(s).textOverflow),
      );
      expect(clip).toEqual(["ellipsis"]);
      // The code's own line keeps its middle (a long-press there selects the code).
      const h1 = (await p1.locator(".chat-header-code").boundingBox())!;
      expect(await p1.evaluate(([x, y]) => !document.elementFromPoint(x!, y!)?.closest(".chip-btn"), [h1.x + 4, h1.y + h1.height / 2])).toBe(true);
      // The back button keeps its own tap.
      const back = p1.getByRole("button", { name: "Back to start" });
      const b = (await back.boundingBox())!;
      expect(await p1.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("button")?.getAttribute("aria-label"), [b.x + b.width / 2, b.y + b.height / 2])).toBe("Back to start");
    });

    test("#11 the rail offers Safety number only once there are keys to compare", async ({ browser }) => {
      const p1 = await openPage(browser, { viewport: { width: 1280, height: 800 } });
      await p1.goto("/");
      await p1.getByRole("button", { name: "Start a chat" }).click();
      await expect(p1.locator(".chat-page")).toHaveAttribute("data-phase", "waiting", { timeout: 15_000 });
      const rail = p1.getByRole("complementary", { name: "Chat details" });
      await expect(rail.getByText("Not connected yet")).toBeVisible();
      await expect(rail.getByRole("button", { name: "Safety number" })).toHaveCount(0);
      const link = await copyInviteLink(p1);
      const p2 = await openPage(browser, { viewport: { width: 1024, height: 800 } });
      await p2.goto(link);
      await p2.getByRole("button", { name: "Join this chat" }).click();
      await expect(rail.getByRole("button", { name: "Safety number" })).toBeVisible({ timeout: 15_000 });
      await expect(p2.getByRole("button", { name: /^Safety number: / })).toBeVisible({ timeout: 15_000 });
      await p2.getByRole("button", { name: "More options" }).click();
      await expect(p2.getByRole("menu", { name: "More options" }).getByRole("menuitem", { name: "Safety number" })).toBeVisible();
    });
  });
});

test.describe("@followup @ended the burned code and the cooling fuse", () => {
  test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");
  test.afterEach(async ({ browser }) => {
    for (const c of browser.contexts()) await c.close();
  });

  test("the ended screens show the chat's code, struck and cooled to ash", async ({ browser }) => {
    const [p1, p2] = await pair(browser, { viewport: { width: 390, height: 700 } });
    const code = (await p1.locator(".chat-header-code").textContent())!.trim();
    await chatAction(p2, "Leave chat");
    await p2.getByRole("dialog", { name: "Leave this chat?" }).getByRole("button", { name: "Leave chat" }).click();
    await expect(p2.getByRole("heading", { name: "You left the chat." })).toBeVisible({ timeout: 10_000 });
    const struck = p2.locator(".ended-code s");
    await expect(struck).toHaveText(code);
    // Read as "Chat code …": the strike is visual, the words say which chat it was.
    expect((await p2.locator(".ended-code").textContent())!.replace(/\s+/g, " ").trim()).toBe(`Chat code ${code}`);
    await p2.evaluate(() => {
      const p = document.createElement("p");
      p.id = "ash-probe";
      p.style.color = "var(--text-muted)";
      document.body.append(p);
    });
    const ash = await colourOf(p2.locator("#ash-probe"));
    await expect.poll(() => colourOf(struck), { timeout: 4000 }).toBe(ash);
    // With motion the strike is a drawn line, not the text decoration.
    const line = await struck.evaluate((el) => {
      const a = getComputedStyle(el, "::after");
      return [a.animationName, a.blockSize, getComputedStyle(el).textDecorationLine];
    });
    expect(line).toEqual(["strike", "2px", "none"]);

    await p1.getByRole("group", { name: "They left" }).getByRole("button", { name: "Wipe now" }).click();
    await p1.getByRole("dialog", { name: "Wipe this chat?" }).getByRole("button", { name: "Wipe chat" }).click();
    await expect(p1.getByRole("heading", { name: "You wiped this chat" })).toBeVisible({ timeout: 10_000 });
    await expect(p1.locator(".ended-code s")).toHaveText(code);
    // A burned chat's code starts warm and cools with the flame; it doesn't start as ash.
    const burnt = p1.locator(".ended-code");
    expect(await colourOf(burnt)).not.toBe(ash);
    await expect.poll(() => colourOf(burnt), { timeout: 4000 }).toBe(ash);
  });

  for (const mode of [{ forcedColors: "active" as const }, { reducedMotion: "reduce" as const }]) {
    test(`${Object.keys(mode)[0]} keeps the strike as a plain line-through`, async ({ browser }) => {
      const [, p2] = await pair(browser, { viewport: { width: 390, height: 700 }, ...mode });
      await chatAction(p2, "Leave chat");
      await p2.getByRole("dialog", { name: "Leave this chat?" }).getByRole("button", { name: "Leave chat" }).click();
      await expect(p2.getByRole("heading", { name: "You left the chat." })).toBeVisible({ timeout: 10_000 });
      expect(await p2.locator(".ended-code s").evaluate((el) => getComputedStyle(el).textDecorationLine)).toContain("line-through");
    });
  }

  test("when they leave, the header's fuse cools from ember to ash", async ({ browser }) => {
    const [p1, p2] = await pair(browser, { viewport: { width: 390, height: 700 } });
    const tip = p1.locator(".chat-header .fuse-tip");
    const ember = await styleOf(p1, '<p style="color: var(--accent)">x</p>', "p", "color");
    const ash = await styleOf(p1, '<p style="color: var(--text-muted)">x</p>', "p", "color");
    // Ink while waiting, it lights when they join (that warms over the same time).
    await expect.poll(() => tip.evaluate((el) => getComputedStyle(el).backgroundColor), { timeout: 4000 }).toBe(ember);
    await chatAction(p2, "Leave chat");
    await p2.getByRole("dialog", { name: "Leave this chat?" }).getByRole("button", { name: "Leave chat" }).click();
    await expect(p1.locator(".chat-page")).toHaveAttribute("data-phase", "contactLeft", { timeout: 10_000 });
    // Mid-way it is neither: it cools, it doesn't jump.
    await p1.waitForTimeout(300);
    const mid = await tip.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(mid === ember || mid === ash).toBe(false);
    await expect.poll(() => tip.evaluate((el) => getComputedStyle(el).backgroundColor), { timeout: 4000 }).toBe(ash);
    // The glow goes with the heat: no blur, no spread.
    await settle(p1);
    expect(await tip.evaluate((el) => getComputedStyle(el).boxShadow)).toMatch(/^none$|0px 0px 0px 0px$/);
  });
});
