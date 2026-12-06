import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { PREFS_KEY, chatAction, copyInviteLink, observe, settle } from "./helpers";

// Real sockets against the local test stack (DEVELOPMENT.md, "Local test stack"): dist-e2e and
// brnr-web's script on :4175, with brnr-worker behind its binding and SESSION_GRACE_SEC=5.
// Never against production.
test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");

const status = (p: Page) => p.locator(".chat-header-phase");

/** What left the browser: every request URL without its fragment (D5 audit). */
const seen: string[] = [];
const contexts: BrowserContext[] = [];
let ipSeq = 0;

async function openPage(browser: Browser): Promise<Page> {
  const ip = `10.9.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;
  // The header reaches the socket's handshake too (routes don't see WebSocket upgrades), so
  // each context has its own connect budget, as each phone has its own IP.
  // Only Chromium knows the clipboard permissions; WebKit refuses the context outright.
  const clip = browser.browserType().name() === "chromium" ? ["clipboard-read", "clipboard-write"] : [];
  // 1024 wide: these journeys use the header's chip, shield and ⋮; @rail covers the rail.
  // Workers allowed (the config blocks them for page.route specs): the join notification is
  // shown through the real worker's registration, and nothing here routes requests.
  const ctx = await browser.newContext({
    viewport: { width: 1024, height: 720 },
    permissions: clip,
    serviceWorkers: "allow",
    extraHTTPHeaders: { "cf-connecting-ip": ip },
  });
  contexts.push(ctx);
  ctx.on("request", (r) => seen.push(r.url().split("#")[0] ?? ""));
  // Each context is its own client: brnr-worker keys its per-IP limit on CF-Connecting-IP, which
  // reaches it through the binding as sent. Otherwise every context shares one IP's limits.

  await ctx.addInitScript((key: string) => {
    localStorage.setItem(key, JSON.stringify({ themeMode: "dark", showReadReceipts: true }));
  }, PREFS_KEY);
  // Headless Chromium reports notifications "denied" whatever the context grants: stand in a
  // granted permission so the opt-in path runs. Showing still goes through the real worker.
  await ctx.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => "granted" });
    Notification.requestPermission = () => Promise.resolve("granted");
  });
  return ctx.newPage();
}

test.afterEach(async () => {
  for (const c of contexts.splice(0)) {
    // After load, no page shows the code in its URL (D5).
    for (const p of c.pages()) seen.push(p.url());
    await c.close();
  }
});

const codeOf = async (p: Page) => (await p.locator(".chat-header-code").textContent())!.replace(/\s/g, "");

/** Each created chat's invite link (`/c#<code>.<ttl>.<commitment>.<psk>`), by code. */
const links = new Map<string, string>();

/** Creator starts a chat (optionally with a timer), returns the page and the code; the link is in `links`. */
async function create(browser: Browser, ttl?: string): Promise<[Page, string]> {
  const p1 = await openPage(browser);
  await p1.goto("/");
  if (ttl) {
    await p1.getByRole("radio", { name: ttl, exact: true }).check();
  }
  await p1.getByRole("button", { name: "Start a chat" }).click();
  await expect(p1).toHaveURL(/\/chat$/);
  await expect(status(p1)).toHaveText("Waiting for them to join", { timeout: 15_000 });
  await expect(p1.getByLabel("Message input")).toHaveAttribute("placeholder", "First message…");
  const code = await codeOf(p1);
  links.set(code, await copyInviteLink(p1));
  return [p1, code];
}

/** Opens the creator's whole share link and taps Join. */
async function join(p: Page, code: string): Promise<void> {
  await p.goto(links.get(code)!);
  await p.getByRole("button", { name: "Join this chat" }).click();
  await expect(p).toHaveURL(/\/chat$/);
}

async function startPair(browser: Browser, ttl?: string): Promise<[Page, Page, string]> {
  const [p1, code] = await create(browser, ttl);
  const p2 = await openPage(browser);
  await join(p2, code);
  await expect(status(p1)).toHaveText("Encrypted", { timeout: 15_000 });
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 15_000 });
  return [p1, p2, code];
}

async function send(from: Page, to: Page, text: string) {
  await from.getByLabel("Message input").fill(text);
  await from.getByRole("button", { name: "Send message" }).click();
  await expect(to.getByText(text)).toBeVisible({ timeout: 10_000 });
}

/**
 * D5: no code or invite in any request URL, the whole test long, nor in any page URL after load.
 * An invite page that was never joined keeps its link in the fragment by design (a reload still
 * works), and a fragment never leaves the browser; joining replaces it.
 */
function auditUrls(code: string) {
  for (const c of contexts) for (const p of c.pages()) seen.push(p.url());
  const psk = links.get(code)?.split(".")[3];
  // Request URLs were recorded without their fragment, so only an open invite page has `/c#`.
  const leaks = seen.filter((u) => !u.includes("/c#") && (u.includes(code) || (psk && u.includes(psk))));
  expect(leaks).toEqual([]);
}

test.beforeEach(() => {
  seen.length = 0;
  links.clear();
});

test("create, join, message both ways; the contact closes the tab and comes back", async ({ browser }) => {
  const [p1, p2, code] = await startPair(browser);
  await send(p1, p2, "hello from the creator");
  await send(p2, p1, "hello from the joiner");

  // View once works once the contact is here, with its D13 copy, then off again.
  await p1.getByRole("button", { name: "View once" }).click();
  await expect(p1.getByText("View once: gone 2 s after they reveal it. They could still screenshot it.")).toBeVisible();
  await expect(p1.getByLabel("Message input")).toHaveAttribute("placeholder", "View once message…");
  await p1.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(p1.getByRole("button", { name: "View once" })).toHaveAttribute("aria-pressed", "false");

  // Close the tab, reopen from the same browser: the local seat rejoins.
  const ctx2 = p2.context();
  await p2.close();
  const p2b = await ctx2.newPage();
  await p2b.goto(links.get(code)!);
  await expect(p2b).toHaveURL(/\/chat$/);
  await expect(status(p2b)).toHaveText("Encrypted", { timeout: 15_000 });
  await send(p2b, p1, "back again");
  await expect(p1.getByText("This chat already has two people.")).toHaveCount(0);
  auditUrls(code);
});

test("the waiting room pins the code card, then the joined row lands on both sides (L3, O6)", async ({ browser, browserName }) => {
  const [p1, code] = await create(browser);
  const groups = code.match(/.{4}/g)!.join(" ");
  await expect(p1).toHaveTitle("Waiting · BRNR");
  // Opt in to the join notification; record what the page shows.
  await p1.evaluate(() => {
    const w = window as unknown as { __notes: string[] };
    w.__notes = [];
    // Record what would be shown (headless Chromium can't show it anyway).
    ServiceWorkerRegistration.prototype.showNotification = (title: string, o?: NotificationOptions) => {
      w.__notes.push(`${title}|${o?.body ?? ""}`);
      return Promise.resolve();
    };
  });
  for (const t of ["first queued", "second queued"]) {
    await p1.getByLabel("Message input").fill(t);
    await p1.getByRole("button", { name: "Send message" }).click();
  }
  const card = p1.getByRole("region", { name: "Send this link to one person" });
  await expect(card).toBeVisible();
  await expect(card.locator("[data-code]")).toHaveText(groups);
  expect(await card.locator("[data-code]").evaluate((el) => getComputedStyle(el).userSelect)).not.toBe("none");
  // The QR stays hidden until asked for, at every width.
  await expect(card.getByRole("img", { name: "QR code of the invite link" })).toBeHidden();
  await card.getByRole("button", { name: "Show QR code" }).click();
  await expect(card.getByRole("img", { name: "QR code of the invite link" })).toBeVisible();
  await expect(card.getByText("Whoever opens it first gets the seat.", { exact: false })).toBeVisible();
  await card.getByRole("button", { name: "Share link" }).click();
  await expect(p1.getByText("Link copied")).toBeVisible();
  expect(links.get(code)).toMatch(new RegExp(`^/c#${code}\\.24h\\.[A-Za-z0-9_-]{43}\\.[A-Za-z0-9_-]{43}$`));
  if (browserName === "chromium") expect(await p1.evaluate(() => navigator.clipboard.readText())).toBe(`${new URL(p1.url()).origin}${links.get(code)}`);
  await card.getByRole("button", { name: "Tell me when they join" }).click();
  await expect(card.getByText("We'll tell you when they join.", { exact: false })).toBeVisible();
  // Nothing on an idle chat page loops forever.
  expect(
    await p1.evaluate(() => [...document.querySelectorAll("*")].filter((el) => getComputedStyle(el).animationIterationCount === "infinite").length),
  ).toBe(0);

  // The creator's tab is in the background when the contact arrives.
  const hide = (p: Page, hidden: boolean) =>
    p.evaluate((h) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (h ? "hidden" : "visible") });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await hide(p1, true);
  const p2 = await openPage(browser);
  await join(p2, code);
  const joinedAt = Date.now();
  await expect(p1.locator(".joined-row")).toContainText("They're here. 2 messages sent.", { timeout: 3_000 });
  await expect(p2.locator(".joined-row")).toContainText("You joined the chat.", { timeout: 3_000 });
  expect(Date.now() - joinedAt).toBeLessThan(3_000);
  await expect(p1.locator(".joined-row s")).toHaveText(groups);
  await expect(card).toHaveCount(0);
  await expect(p1.getByText("They joined", { exact: true })).toHaveCount(0); // no toast (UX-24)
  await expect.poll(() => p1.evaluate(() => (window as unknown as { __notes: string[] }).__notes)).toEqual([
    "They joined|Your chat is ready.",
  ]);
  await expect(p2.getByText("second queued")).toBeVisible({ timeout: 10_000 });
  await p2.getByLabel("Message input").fill("hello while hidden");
  await p2.getByRole("button", { name: "Send message" }).click();
  await expect(p1).toHaveTitle("(1) BRNR", { timeout: 10_000 });
  await hide(p1, false);
  await expect(p1).toHaveTitle("They joined · BRNR");
  await expect(status(p1)).toHaveText("Encrypted");

  await p1.getByRole("button", { name: "Compare safety numbers" }).click();
  // L4: the joined row opens the same dialog as the chip and the menu.
  await expect(p1.getByRole("dialog", { name: "Safety number" })).toBeVisible();
  auditUrls(code);
});

test("the code card stays through a reconnect and never hides the composer on a short screen (L3)", async ({ browser }) => {
  const [p1, code] = await create(browser);
  const card = p1.getByRole("region", { name: "Send this link to one person" });
  await p1.context().setOffline(true);
  await expect(status(p1)).not.toHaveText("Waiting for them to join", { timeout: 30_000 });
  await expect(card).toBeVisible();
  await p1.context().setOffline(false);
  await expect(status(p1)).toHaveText("Waiting for them to join", { timeout: 15_000 });
  // Landscape phone height, QR open.
  await p1.setViewportSize({ width: 844, height: 390 });
  await card.getByRole("button", { name: "Show QR code" }).click();
  await expect(p1.getByLabel("Message input")).toBeInViewport();
  auditUrls(code);
});

// Audits the resting page: an entering message is mid-fade for 220 ms, which isn't its contrast.
const axe = async (p: Page) => {
  await settle(p);
  return (await new AxeBuilder({ page: p }).analyze()).violations.map((v) => `${v.id}: ${v.nodes.length}`);
};

test("the log: role=log over a list, sender and state in text, receipts add no child, axe 0 waiting/paired/receipts (L5)", async ({ browser }) => {
  const [p1, code] = await create(browser);
  await p1.getByLabel("Message input").fill("before the join");
  await p1.getByRole("button", { name: "Send message" }).click();
  expect(await axe(p1)).toEqual([]); // waiting, with a queued message
  const p2 = await openPage(browser);
  await join(p2, code);
  await expect(status(p1)).toHaveText("Encrypted", { timeout: 15_000 });
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 15_000 });
  await send(p2, p1, "hello from the joiner");
  const log = p1.getByRole("log", { name: "Messages" });
  await expect(log.getByRole("list")).toHaveCount(1);
  await expect(log.getByRole("listitem").filter({ hasText: "hello from the joiner" })).toContainText("Them:");
  await expect(log.getByRole("listitem").filter({ hasText: "before the join" })).toContainText("You:");

  // A receipt arriving changes text in place: no child is added to the list.
  await p1.evaluate(() => {
    const w = window as unknown as { __added: number };
    w.__added = 0;
    new MutationObserver((ms) => ms.forEach((m) => (w.__added += m.addedNodes.length))).observe(document.querySelector(".msg-list")!, { childList: true });
  });
  await send(p1, p2, "seen soon");
  await expect(p1.locator(".receipt").last()).toContainText("Seen", { timeout: 10_000 });
  const added = await p1.evaluate(() => (window as unknown as { __added: number }).__added);
  expect(added).toBe(1); // the message itself, nothing for the receipt
  // Receipts, times and reactions sit in aria-live="off" parts; our own messages aren't announced.
  await expect(p1.locator(".msg-mine .msg-meta").last()).toHaveAttribute("aria-live", "off");
  await expect(p1.locator("li.msg-mine").last()).toHaveAttribute("aria-live", "off");
  expect(await axe(p1)).toEqual([]); // paired, receipts on
  expect(await axe(p2)).toEqual([]);
  auditUrls(code);
});

test("typing shows in a status region, even before any message (A11Y-4)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  await p2.getByLabel("Message input").pressSequentially("hey", { delay: 30 });
  const typing = p1.locator(".typing-status");
  await expect(typing).toHaveAttribute("role", "status");
  await expect(typing).toHaveText("They're typing", { timeout: 5_000 });
  await p2.getByLabel("Message input").fill("");
  await expect(typing).toHaveText("", { timeout: 5_000 });
});

test("view once: tap to reveal, then gone 2 s later on both sides, however much the contact types (CQ-1, A11Y-13)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  await p1.getByRole("button", { name: "View once" }).click();
  await p1.getByLabel("Message input").fill("read me once");
  await p1.getByRole("button", { name: "Send message" }).click();
  const reveal = p2.getByRole("button", { name: /Show message/ });
  await expect(reveal).toBeVisible({ timeout: 10_000 });
  await expect(p2.getByText("read me once")).toHaveCount(0);
  await observe(p2, 3_000); // shown but not revealed: nothing burns
  await expect(reveal).toBeVisible();
  // Shift+F10 on the hidden message opens nothing: no Copy or Report before the burn.
  await reveal.focus();
  await p2.keyboard.press("Shift+F10");
  await expect(p2.getByRole("menu", { name: "Message actions" })).toBeHidden();
  // Nor does a report include it.
  const via = await chatAction(p2, "Report", "click");
  await expect(p2.getByRole("dialog").getByText("read me once")).toHaveCount(0);
  await p2.keyboard.press("Escape");
  // The dialog's close event, a task later, returns focus to the rail's Report, or to ⋮ when a
  // menu item opened it: let it land first.
  const rail = await p2.getByRole("complementary", { name: "Chat details" }).isVisible();
  await expect(rail ? via : p2.getByRole("button", { name: "More options" })).toBeFocused();
  // The menu's own close (a toggle event) can return focus once more; no person types this fast.
  await observe(p2, 300);
  await reveal.focus();
  await expect(reveal).toBeFocused();
  await reveal.press("Enter"); // keyboard works
  await expect(p2.getByText("read me once")).toBeVisible();
  // Focus moved to the text, not to <body>.
  await expect.poll(() => p2.evaluate(() => document.activeElement?.classList.contains("bubble")), { timeout: 1_000 }).toBe(true);
  const t0 = Date.now();
  // The creator keeps typing, which re-renders p2's page every few hundred ms.
  for (let i = 0; i < 6; i++) await p1.getByLabel("Message input").pressSequentially("a", { delay: 250 });
  await expect(p2.getByText("read me once")).toHaveCount(0, { timeout: 5_000 });
  expect(Date.now() - t0).toBeLessThan(4_000);
  // An ash line keeps its place on both sides; no toast.
  await expect(p2.getByText("View once · burned")).toBeVisible();
  await expect(p1.getByText("Opened · burned")).toBeVisible({ timeout: 10_000 });
});

test("keyboard only: start, join, send, open the message actions with Shift+F10, react and report (L5, A11Y-1)", async ({ browser }) => {
  const p1 = await openPage(browser);
  await p1.goto("/");
  await p1.keyboard.press("Tab"); // Settings
  await p1.keyboard.press("Tab"); // Start a chat
  await expect(p1.getByRole("button", { name: "Start a chat" })).toBeFocused();
  await p1.keyboard.press("Enter");
  await expect(status(p1)).toHaveText("Waiting for them to join", { timeout: 15_000 });
  const link = await copyInviteLink(p1);
  const p2 = await openPage(browser);
  await p2.goto(link);
  await p2.getByRole("button", { name: "Join this chat" }).focus();
  await p2.keyboard.press("Enter");
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 15_000 });
  await expect(status(p1)).toHaveText("Encrypted", { timeout: 15_000 });
  await expect(p2.getByLabel("Message input")).toBeFocused();
  await p2.keyboard.type("typed with keys");
  await p2.keyboard.press("Enter");
  await expect(p1.getByText("typed with keys")).toBeVisible({ timeout: 10_000 });

  // p1 reaches the message's actions by keyboard: Shift+Tab from the composer into the log.
  await p1.getByLabel("Message input").focus();
  const actions = p1.getByRole("button", { name: "Message actions" }).last();
  for (let i = 0; i < 8 && !(await actions.evaluate((el) => el === document.activeElement)); i++) await p1.keyboard.press("Shift+Tab");
  await expect(actions).toBeFocused();
  await p1.keyboard.press("Shift+F10");
  const menu = p1.getByRole("menu", { name: "Message actions" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Report" })).toBeVisible();
  await p1.keyboard.press("Enter"); // the first reaction
  await expect(p2.locator(".reaction-chip")).toHaveText("🔥", { timeout: 10_000 });
  await actions.focus();
  await p1.keyboard.press("Enter");
  // Opened when focus is in it (a closing menu still shows while it fades out).
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await p1.keyboard.press("End");
  await expect(menu.getByRole("menuitem", { name: "Report" })).toBeFocused();
  await p1.keyboard.press("Enter");
  await expect(p1.getByRole("dialog", { name: "Report this message" })).toBeVisible();
  await p1.keyboard.press("Escape");
  // And p2 reaches Delete for both on its own message.
  await p2.getByRole("button", { name: "Message actions" }).last().focus();
  await p2.keyboard.press("Enter");
  await expect(p2.getByRole("menu", { name: "Message actions" })).toBeVisible();
  await p2.keyboard.press("End");
  await expect(p2.getByRole("menuitem", { name: "Delete for both" })).toBeFocused();
  await p2.keyboard.press("Escape");
});

test("touch: a tap selects a message and its actions sit above the composer (O5, UX-7)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  await send(p2, p1, "tap me");
  // Emulate a touch tap on p1 (desktop context): pointerType "touch" through CDP.
  const box = (await p1.locator(".bubble", { hasText: "tap me" }).boundingBox())!;
  const cdp = await p1.context().newCDPSession(p1);
  for (const type of ["touchStart", "touchEnd"] as const)
    await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: box.x + 10, y: box.y + 10 }] });
  const bar = p1.getByRole("group", { name: "Actions for: tap me" });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole("button", { name: "Report" })).toBeVisible();
  await bar.getByRole("button", { name: "React with 🔥" }).click();
  await expect(bar).toHaveCount(0);
  await expect(p2.locator(".reaction-chip")).toHaveText("🔥", { timeout: 10_000 });
});

test("offline then back: announced as transitions, never 'may be blocking', header and banner agree (A11Y-6)", async ({ browser }) => {
  const [p1] = await startPair(browser);
  await p1.context().setOffline(true);
  await expect(status(p1)).toHaveText("Offline", { timeout: 30_000 });
  await expect(p1.getByTestId("connectivity-banner")).toHaveAttribute("data-state", "offline");
  const region = p1.getByRole("status").filter({ hasText: /offline|online|Reconnected/ });
  await expect(region).toHaveText("You're offline.");
  await expect(p1.getByTestId("connectivity-banner")).not.toHaveAttribute("role", "status");
  await p1.context().setOffline(false);
  await expect(status(p1)).toHaveText("Encrypted", { timeout: 45_000 });
  await expect(p1.getByRole("status").filter({ hasText: /Reconnected|Back online/ })).toBeVisible();
  await expect(p1.getByText("may be blocking", { exact: false })).toHaveCount(0);
});

test("the burn explainer says this chat's real timer, what no timer reaches, and that it isn't audited (UX-13)", async ({ browser }) => {
  const [p1] = await create(browser, "1 hour");
  // No message yet on a 1-hour chat: the chip says how long one lasts (ZUX-3).
  await p1.getByRole("button", { name: /^Messages burn after 1 hour \(chat ends / }).click();
  const d = p1.getByRole("dialog", { name: "What happens when this chat burns?" });
  await expect(d.getByText("Messages burn 1 hour after they're sent, or when the chat ends if that's sooner.")).toBeVisible();
  await expect(d.getByText("Anything they screenshot or copy.")).toBeVisible();
  await expect(d.getByText("Messages either of you reports.", { exact: false })).toBeVisible();
  await expect(d.getByText("BRNR's encryption has not been independently audited.")).toBeVisible();
  await expect(d.getByText("24 hours", { exact: false })).toHaveCount(0);
  // A new tab: leaving this one would leave the chat.
  const privacy = d.getByRole("link", { name: "Read the privacy policy" });
  await expect(privacy).toHaveAttribute("href", "https://brnr.ashwinsathian.com/privacy");
  await expect(privacy).toHaveAttribute("target", "_blank");
});

test("expiry as material: every bubble burns down by shape, and a message near its end says when (L7, UX-5)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser, "1 hour");
  await send(p1, p2, "watch me burn");
  await send(p2, p1, "me too");
  const mine = p1.locator(".bubble-mine", { hasText: "watch me burn" });
  const glyphs = p1.locator(".burn-glyph");
  await expect(glyphs).toHaveCount(2);
  await expect(mine).toHaveAttribute("data-step", "0");
  await expect(glyphs.first()).toContainText(/Burns (tomorrow )?at /); // in words for screen readers; near midnight the hour is tomorrow
  // On a 1-hour chat the header counts down to the next burn, on the server's clock; its name
  // keeps the chat's end (ZUX-3).
  await expect(p1.getByRole("button", { name: /^Next burns in (1 h|\d+ min) \(chat ends / })).toBeVisible();

  // 55 of 60 minutes later (92 % elapsed): step 3, and the time shows.
  await p1.clock.setFixedTime(Date.now() + 55 * 60_000);
  await p1.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(mine).toHaveAttribute("data-step", "3");
  await expect(p1.locator(".msg-mine .burn-glyph")).toContainText(/Burns at \d/);
  await expect(p1.locator(".msg-mine .burn-glyph .meta")).toBeVisible();
  // Without colour: the ring keeps one quarter of four (polled: the ring transitions), and
  // forced colours keep it drawn.
  const ring = () => p1.locator(".msg-mine .burn-glyph .burn-ring-fill").evaluate((e) => getComputedStyle(e).strokeDasharray.replace(/px/g, ""));
  await expect.poll(ring).toBe("1, 4");
  await p1.emulateMedia({ forcedColors: "active" });
  await expect.poll(ring).toBe("1, 4");
  await p1.screenshot({ path: test.info().outputPath("forced-colors-step3.png") });
});

test("the burn moment: 700 ms (--dur-burn) on a delete, 120 ms with reduced motion (L7)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  for (const t of ["burn slow", "burn fast"]) await send(p1, p2, t);
  const watch = (p: Page) =>
    p.evaluate(
      () =>
        new Promise<number[]>((resolve) => {
          new MutationObserver((_ms, o) => {
            const ghost = document.querySelector(".msg-burning");
            if (!ghost) return;
            o.disconnect();
            resolve(ghost.getAnimations({ subtree: true }).map((a) => Number(a.effect?.getTiming().duration)));
          }).observe(document.querySelector(".msg-list")!, { childList: true, subtree: true });
        }),
    );
  let durations = watch(p1);
  await p1.getByText("burn slow").click({ button: "right" });
  await p1.getByRole("menuitem", { name: "Delete for both" }).click();
  expect(await durations).toContain(700);
  await p1.emulateMedia({ reducedMotion: "reduce" });
  durations = watch(p1);
  await p1.getByText("burn fast").click({ button: "right" });
  await p1.getByRole("menuitem", { name: "Delete for both" }).click();
  expect(Math.max(...(await durations))).toBeLessThanOrEqual(120);
});

test("return list: Start lists the open chat without its code, from local data only; it goes when the chat ends (D17)", async ({ browser }) => {
  const [, p2, code] = await startPair(browser);
  await p2.getByRole("button", { name: "Back to start" }).click();
  await expect(p2).toHaveURL(/\/$/);
  const list = p2.getByRole("region", { name: "Your open chats" });
  await expect(list).toBeVisible();
  const groups = code.match(/.{4}/g)!.join(" ");
  expect(await list.textContent()).not.toContain(groups);
  expect(await list.textContent()).not.toContain(code);
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list.getByRole("button")).toHaveAccessibleName(/^Go back to the chat opened (yesterday )?at [^,]+, ends (tomorrow )?at .+$/);

  // A fresh load of Start makes no availability or socket call: the list is local.
  const calls: string[] = [];
  p2.on("request", (r) => calls.push(r.url()));
  await p2.reload();
  await expect(list).toBeVisible();
  await observe(p2, 500);
  expect(calls.filter((u) => /availability|socket\.io|\/v1\//.test(u))).toEqual([]);

  await list.getByRole("button").first().click();
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 15_000 });

  // Past the chat's end, the next start sweeps it: no row, no keys left for it.
  await p2.getByRole("button", { name: "Back to start" }).click();
  await p2.clock.setFixedTime(Date.now() + 25 * 3_600_000);
  await p2.reload();
  await expect(p2.getByRole("button", { name: "Start a chat" })).toBeVisible();
  await expect(list).toHaveCount(0);
  await expect
    .poll(() => p2.evaluate(async () => (await indexedDB.databases()).filter((d) => d.name?.startsWith("brnr-chat:")).length))
    .toBe(0);
  auditUrls(code);
});

test("after a quick exit, the tab is blank and Start offers no way back to the chat in a new tab (O6, ZUX-6)", async ({ browser }) => {
  const [, p2, code] = await startPair(browser);
  await p2.getByLabel("Message input").focus();
  await p2.keyboard.press("Escape");
  await p2.keyboard.press("Escape");
  await expect(p2).toHaveURL("about:blank");
  // Another tab of the same browser doesn't list it either.
  const tab = await p2.context().newPage();
  await tab.goto("/");
  await expect(tab.getByRole("button", { name: "Start a chat" })).toBeVisible();
  await observe(tab, 500);
  await expect(tab.getByRole("region", { name: "Your open chats" })).toHaveCount(0);
  expect(await tab.evaluate(() => JSON.stringify(localStorage))).not.toContain(code);
});

test("the same chat in two tabs shows one composer, and the second can take over", async ({ browser }) => {
  const [p1, p2, code] = await startPair(browser);
  const tab2 = await p1.context().newPage();
  await tab2.goto(links.get(code)!);
  await expect(tab2.getByText("This chat is open in another tab.")).toBeVisible({ timeout: 10_000 });
  const composers = async () =>
    (await p1.getByLabel("Message input").count()) + (await tab2.getByLabel("Message input").count());
  expect(await composers()).toBe(1);

  await tab2.getByRole("button", { name: "Use it here" }).click();
  await expect(status(tab2)).toHaveText("Encrypted", { timeout: 15_000 });
  await expect(p1.getByText("Moved to another tab.")).toBeVisible({ timeout: 10_000 });
  expect(await composers()).toBe(1);
  // The log that mounted after the take-over still follows new messages to the bottom.
  for (let i = 0; i < 14; i++) {
    await p2.getByLabel("Message input").fill(`line ${i}`);
    await p2.getByRole("button", { name: "Send message" }).click();
  }
  await expect(tab2.getByText("line 13", { exact: true })).toBeInViewport({ timeout: 10_000 });
  auditUrls(code);
});

test("a third person gets a refusal with no composer", async ({ browser }) => {
  const [, , code] = await startPair(browser);
  const p3 = await openPage(browser);
  // The invite says so before any Join button (live #22).
  await p3.goto(links.get(code)!);
  await expect(p3.getByRole("heading", { name: "This chat already has two people, or it has ended." })).toBeVisible({ timeout: 10_000 });
  await expect(p3.getByRole("button", { name: "Join this chat" })).toHaveCount(0);
  await expect(p3.getByLabel("Message input")).toHaveCount(0);
  auditUrls(code);
});

test("a typo'd link finds nothing, a bare code is refused, and opening a link without tapping takes no seat", async ({ browser }) => {
  const [, code] = await create(browser);
  const link = links.get(code)!;
  const typo = code.slice(0, 11) + (code[11] === "0" ? "1" : "0");

  const p2 = await openPage(browser);
  await p2.goto("/");
  await p2.getByLabel("Have a link?").fill(link.replace(code, typo));
  await p2.getByRole("button", { name: "Join", exact: true }).click();
  await expect(p2.getByText("This chat doesn't exist.")).toBeVisible();
  await expect(p2.getByRole("button", { name: "Join this chat" })).toHaveCount(0);

  // Links only: the code alone opens nothing and claims nothing.
  await p2.goto("/");
  await p2.getByLabel("Have a link?").fill(code);
  await p2.getByRole("button", { name: "Join", exact: true }).click();
  await expect(p2.locator("#join-error")).toHaveText("A code on its own can't join. Ask them to send the whole link.");

  // Someone opens the link but never taps Join.
  const lurker = await openPage(browser);
  await lurker.goto(link);
  await expect(lurker.getByRole("button", { name: "Join this chat" })).toBeVisible();
  await observe(lurker, 1_000);

  // The seat is still free: the real contact pastes the whole link.
  await p2.getByLabel("Have a link?").fill(`${new URL(p2.url()).origin}${link}`);
  await p2.getByRole("button", { name: "Join", exact: true }).click();
  await p2.getByRole("button", { name: "Join this chat" }).click();
  await expect(p2).toHaveURL(/\/chat$/);
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 15_000 });
  auditUrls(code);
  auditUrls(typo);
});

test("messages written before the contact joins arrive in order when they do (D8)", async ({ browser }) => {
  const [p1, code] = await create(browser);
  for (const t of ["queued one", "queued two", "queued three"]) {
    await p1.getByLabel("Message input").fill(t);
    await p1.getByRole("button", { name: "Send message" }).click();
  }
  await expect(p1.getByText("Sends when they join", { exact: true })).toHaveCount(3);
  await observe(p1, 20_000);

  const p2 = await openPage(browser);
  await join(p2, code);
  await expect(p2.getByText("queued three")).toBeVisible({ timeout: 20_000 });
  const order = await p2.locator(".bubble").allTextContents();
  expect(order.filter((t) => t.startsWith("queued"))).toEqual(["queued one", "queued two", "queued three"]);
  await expect(p1.getByText("Sends when they join", { exact: true })).toHaveCount(0);
  auditUrls(code);
});

test("a message deleted while the contact was offline is gone when they reconnect", async ({ browser }) => {
  const [p1, p2, code] = await startPair(browser);
  await send(p1, p2, "delete me later");
  await send(p1, p2, "keep me");

  await p2.context().setOffline(true);
  await expect(status(p2)).not.toHaveText("Encrypted", { timeout: 30_000 });
  await p1.getByText("delete me later").click({ button: "right" });
  await p1.getByRole("menuitem", { name: "Delete for both" }).click();
  await expect(p1.getByText("delete me later")).toHaveCount(0);

  await p2.context().setOffline(false);
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 15_000 });
  // The delete leaves p1 after its 5 s Undo window.
  await expect(p2.getByText("delete me later")).toHaveCount(0, { timeout: 15_000 });
  await expect(p2.getByText("keep me")).toBeVisible();
  auditUrls(code);
});

test("a session chat ends after its grace period with nobody there (D7, SESSION_GRACE_SEC=5)", async ({ browser }) => {
  const [p1, p2, code] = await startPair(browser, "Until you both leave");
  await send(p1, p2, "short-lived");
  const ctx1 = p1.context();
  await p1.close();
  await p2.close();
  await new Promise((r) => setTimeout(r, 8_000));
  const back = await ctx1.newPage();
  await back.goto(links.get(code)!);
  await expect(back.getByRole("heading", { name: "This chat burned." })).toBeVisible({ timeout: 15_000 });
  await expect(back.getByText("You were both away for 10 minutes.")).toBeVisible();
  auditUrls(code);
});

test("wipe is one dialog, one confirm, resolves on the server ack, and both see who wiped (P-A2, D12)", async ({ browser }) => {
  const [p1, p2, code] = await startPair(browser);
  await send(p1, p2, "wipe me");

  // A double-click on the menu item wipes nothing: the second click lands on the dialog's
  // backdrop (or Cancel), never on Wipe chat (D12).
  await chatAction(p1, "Wipe chat", "dblclick");
  await observe(p1, 500);
  await expect(p1.getByText("wipe me")).toBeVisible();
  await expect(p2.getByText("wipe me")).toBeVisible();
  await expect(p1.getByText("Tap again", { exact: false })).toHaveCount(0);
  if (await p1.getByRole("dialog", { name: "Wipe this chat?" }).isVisible()) await p1.keyboard.press("Escape");

  await chatAction(p1, "Wipe chat", "click");
  const dialog = p1.getByRole("dialog", { name: "Wipe this chat?" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();

  // Three actions from ⋮ to wiped: ⋮, Wipe chat, Wipe chat.
  const sentAt = Date.now();
  await dialog.getByRole("button", { name: "Wipe chat" }).click();
  // The log burns for 1 s first (CHAT_BURN_MS), then the ended screen.
  await expect(p1.getByRole("heading", { name: "You wiped this chat" })).toBeVisible({ timeout: 3_000 });
  expect(Date.now() - sentAt).toBeLessThan(3_000);
  await expect(p2.getByRole("heading", { name: "They wiped this chat" })).toBeVisible({ timeout: 3_000 });
  await expect(p1.getByText("Couldn't wipe the chat")).toHaveCount(0);
  auditUrls(code);
});

test("offline, wipe offers Clear this screen and keeps the seat (D11)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  await send(p1, p2, "still here");

  await p1.context().setOffline(true);
  await expect(status(p1)).not.toHaveText("Encrypted", { timeout: 30_000 });
  await chatAction(p1, "Wipe chat", "click");
  const dialog = p1.getByRole("dialog", { name: "Clear this screen?" });
  await expect(dialog.getByText("Can't reach BRNR, so the server copy stays until it burns", { exact: false })).toBeVisible();
  await dialog.getByRole("button", { name: "Clear this screen" }).click();
  await expect(p1.getByText("still here")).toHaveCount(0);
  await expect(p2.getByRole("heading", { name: /wiped this chat/ })).toHaveCount(0);

  // Back online: still in the chat, the cleared message stays gone, and the wipe works now.
  await p1.context().setOffline(false);
  await expect(status(p1)).toHaveText("Encrypted", { timeout: 15_000 });
  await expect(p1.getByText("still here")).toHaveCount(0);
  await send(p2, p1, "after the clear");
});

test("a contact offline during the wipe sees who wiped it, and no messages, when back (D11)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  await send(p1, p2, "gone soon");
  await p2.context().setOffline(true);
  await expect(status(p2)).not.toHaveText("Encrypted", { timeout: 30_000 });
  await chatAction(p1, "Wipe chat", "click");
  await p1.getByRole("dialog").getByRole("button", { name: "Wipe chat" }).click();
  await expect(p1.getByRole("heading", { name: "You wiped this chat" })).toBeVisible({ timeout: 5_000 });
  await p2.context().setOffline(false);
  // The socket may still be in its reconnect backoff.
  await expect(p2.getByRole("heading", { name: "They wiped this chat" })).toBeVisible({ timeout: 45_000 });
  await expect(p2.locator(".bubble")).toHaveCount(0);
});

test("safety numbers: one dialog from the chip, a 4-column grid, Mark verified survives a reload (L4)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  const chip = p1.getByRole("button", { name: "Not verified" });
  await chip.click();
  const dialog = p1.getByRole("dialog", { name: "Safety number" });
  const groups = dialog.getByRole("listitem");
  await expect(groups).toHaveCount(12);
  await expect(groups.first()).toHaveAccessibleName(/^Group 1 of 12: \d \d \d \d \d$/);
  const rows = new Set(await groups.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top))));
  expect(rows.size).toBe(3);
  // Both sides compute the same number.
  await p2.getByRole("button", { name: "Not verified" }).click();
  expect(await p2.getByRole("dialog", { name: "Safety number" }).getByRole("listitem").allTextContents()).toEqual(await groups.allTextContents());
  await dialog.getByRole("button", { name: "Copy" }).click();
  await expect(p1.getByText("Safety number copied")).toBeVisible();
  await dialog.getByRole("button", { name: "They match. Mark verified." }).click();
  await expect(dialog.locator(".safety-verified")).toHaveText("Verified by you");
  await expect(dialog.getByRole("status")).toHaveText("Verified by you.");
  await expect(dialog.getByRole("button", { name: "Copy" })).toBeFocused();
  await p1.keyboard.press("Escape");
  await expect(p1.getByRole("button", { name: "Verified by you" })).toBeVisible();
  await p1.reload();
  await expect(status(p1)).toHaveText("Encrypted", { timeout: 15_000 });
  await expect(p1.getByRole("button", { name: "Verified by you" })).toBeVisible();
  // At 320 the dialog doesn't scroll sideways, and groups never re-flow 3 + 1.
  await p1.setViewportSize({ width: 320, height: 640 });
  await p1.getByRole("button", { name: "Verified by you" }).click();
  const d = p1.getByRole("dialog", { name: "Safety number" });
  expect(await d.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  const rows320 = new Set(await d.getByRole("listitem").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top))));
  expect(rows320.size).toBe(4);
});

test("Leave is one confirm, ends on You left with the way to Start, and the seat can't come back (D2, D22)", async ({ browser }) => {
  const [p1, p2, code] = await startPair(browser);
  await chatAction(p2, "Leave chat", "click");
  const dialog = p2.getByRole("dialog", { name: "Leave this chat?" });
  await expect(dialog.getByText("You can't come back to it after leaving.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Stay" })).toBeFocused();
  await dialog.getByRole("button", { name: "Leave chat" }).click();
  await expect(p2.getByRole("heading", { name: "You left the chat." })).toBeVisible({ timeout: 10_000 });
  await p2.getByRole("button", { name: "Start a new chat" }).click();
  await expect(p2).toHaveURL(/\/$/);
  await expect(status(p1)).toHaveText("They left this chat", { timeout: 10_000 });
  // The invite checks first, so the dead link says so before any Join button.
  await p2.goto(links.get(code)!);
  await expect(p2.getByRole("heading", { name: /This chat already has two people|This chat burned/ })).toBeVisible({ timeout: 10_000 });
  await expect(p2.getByRole("button", { name: "Join this chat" })).toHaveCount(0);
  await expect(p2.getByLabel("Message input")).toHaveCount(0);
  auditUrls(code);
});

test("delete for both waits for Undo; Report in the message menu isn't styled as destructive (O6, UX-19)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  await send(p1, p2, "maybe delete");
  await p1.getByText("maybe delete").click({ button: "right" });
  await p1.getByRole("menuitem", { name: "Delete for both" }).click();
  await expect(p1.getByText("maybe delete")).toHaveCount(0);
  // Focus moves to Undo, so a keyboard user can take it back with Enter.
  await expect(p1.getByRole("button", { name: "Undo" })).toBeFocused();
  await p1.keyboard.press("Enter");
  await expect(p1.getByText("maybe delete")).toBeVisible();
  await observe(p2, 6_000);
  await expect(p2.getByText("maybe delete")).toBeVisible();

  await p1.getByText("maybe delete").click({ button: "right" });
  await p1.getByRole("menuitem", { name: "Delete for both" }).click();
  await expect(p2.getByText("maybe delete")).toBeVisible(); // still held
  await expect(p2.getByText("maybe delete")).toHaveCount(0, { timeout: 10_000 });
  // The Undo toast never outlives the window, even hovered.
  await expect(p1.getByRole("button", { name: "Undo" })).toHaveCount(0);

  await send(p1, p2, "report me");
  await p2.getByText("report me").click({ button: "right" });
  const report = p2.getByRole("menuitem", { name: "Report" });
  await expect(report).not.toHaveClass(/menu-item-danger/);
  await p2.keyboard.press("Escape");
});

test("a nickname can't carry hidden or reordering characters (SEC-9)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  await chatAction(p2, "Settings", "click");
  await p2.getByLabel("Nickname").fill("Sam\u202E\u200B✓ok");
  await p2.getByLabel("Nickname").press("Enter");
  await expect(p1.locator(".chat-header-nick")).toHaveText("Says they're Sam✓ok", { timeout: 10_000 });
  const raw = await p1.locator(".chat-header-nick").textContent();
  expect(raw).not.toMatch(/[\u202E\u200B]/);
  // Never inside the trust line.
  await expect(p1.locator(".chat-header-status")).not.toContainText("Sam");
});

test("a chat survives token expiry, going offline and a reload (#1)", async ({ browser }) => {
  test.setTimeout(8 * 60_000);
  const [p1, p2, code] = await startPair(browser);
  await send(p1, p2, "before the wait");

  // Idle past three 60 s access-token lifetimes, then drop the network.
  await observe(p1, 3 * 60_000);
  await p1.context().setOffline(true);
  await expect(status(p1)).not.toHaveText("Encrypted", { timeout: 30_000 });
  await observe(p1, 90_000);
  await p1.context().setOffline(false);

  await expect(status(p1)).toHaveText("Encrypted", { timeout: 10_000 });
  await send(p1, p2, "after offline");
  await send(p2, p1, "reply after offline");

  await p1.reload();
  await expect(status(p1)).toHaveText("Encrypted", { timeout: 10_000 });
  await send(p1, p2, "after reload");
  auditUrls(code);
});

test("create to link: Start gives a usable invite link within 1500 ms on a 4x-throttled phone", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile-chrome", "a phone budget: mobile-chrome only");
  await page.setExtraHTTPHeaders({ "cf-connecting-ip": `10.8.0.${ipSeq++ & 255}` });
  await page.addInitScript((key: string) => {
    localStorage.setItem(key, JSON.stringify({ themeMode: "dark", showReadReceipts: true }));
  }, PREFS_KEY);
  await page.goto("/");
  const start = page.getByRole("button", { name: "Start a chat" });
  await expect(start).toBeVisible();
  await settle(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  // Timed in the page: from the tap's click event to the frame the link's buttons appear in.
  await page.evaluate(() => {
    const w = window as unknown as { __linkMs: Promise<number> };
    w.__linkMs = new Promise((resolve) => {
      let t0 = 0;
      addEventListener("click", () => (t0 ||= performance.now()), { capture: true });
      new MutationObserver((_m, o) => {
        if (!t0 || ![...document.querySelectorAll("button")].some((b) => b.textContent === "Copy link")) return;
        o.disconnect();
        resolve(performance.now() - t0);
      }).observe(document.body, { childList: true, subtree: true });
    });
  });
  await start.click();
  const card = page.getByRole("region", { name: "Send this link to one person" });
  await expect(card.getByRole("button", { name: "Copy link" })).toBeVisible({ timeout: 15_000 });
  await expect(card.getByRole("button", { name: "Share link" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Show QR code" })).toBeVisible();
  const ms = await page.evaluate(() => (window as unknown as { __linkMs: Promise<number> }).__linkMs);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  testInfo.annotations.push({ type: "create-to-link-ms", description: ms.toFixed(0) });
  console.log(`create to link: ${ms.toFixed(0)} ms (CPU 4x)`);
  expect(ms).toBeLessThanOrEqual(1500);
});
