import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { PREFS_KEY } from "./helpers";

// Real sockets against the local test stack (DEVELOPMENT.md, "Live dist"):
// dist-e2e on :4175 and the test API with JWT_ACCESS_TTL_SEC=60 and SESSION_GRACE_SEC=5.
// Never against production.
test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");

const status = (p: Page) => p.locator(".chat-header-phase");

/** What left the browser: every request URL without its fragment (D5 audit). */
const seen: string[] = [];
const contexts: BrowserContext[] = [];
let ipSeq = 0;

async function openPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  contexts.push(ctx);
  ctx.on("request", (r) => seen.push(r.url().split("#")[0]));
  // Each context is its own client: the test API, like production behind cloudflared, trusts
  // CF-Connecting-IP from a loopback peer. Otherwise every context shares one IP's limits.
  const ip = `10.9.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;
  await ctx.route("**/v1/**", (r) =>
    r.continue({ headers: { ...r.request().headers(), "cf-connecting-ip": ip } }),
  );
  await ctx.addInitScript((key: string) => {
    localStorage.setItem(key, JSON.stringify({ themeMode: "dark", showReadReceipts: true }));
  }, PREFS_KEY);
  // Headless Chromium reports notifications "denied" whatever the context grants: stand in a
  // granted permission so the opt-in path runs. Showing still goes through the real worker.
  await ctx.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => "granted" });
    Notification.requestPermission = async () => "granted";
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

/** Creator starts a chat (optionally with a timer), returns the page and the code. */
async function create(browser: Browser, ttl?: string): Promise<[Page, string]> {
  const p1 = await openPage(browser);
  await p1.goto("/");
  if (ttl) {
    await p1.getByRole("button", { name: "Change" }).click();
    await p1.getByRole("radio", { name: ttl, exact: true }).check();
  }
  await p1.getByRole("button", { name: "Start a chat" }).click();
  await expect(p1).toHaveURL(/\/chat$/);
  await expect(status(p1)).toHaveText("Waiting for your contact", { timeout: 15_000 });
  await expect(p1.getByLabel("Message input")).toHaveAttribute("placeholder", "Write the first message…");
  return [p1, await codeOf(p1)];
}

/** Opens the share link and taps Join. */
async function join(p: Page, code: string): Promise<void> {
  await p.goto(`/c#${code}`);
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
  await from.getByLabel("Message input").press("Enter");
  await expect(to.getByText(text)).toBeVisible({ timeout: 10_000 });
}

/** D5: no code in any request URL, the whole test long, nor in any page URL after load. */
function auditUrls(code: string) {
  for (const c of contexts) for (const p of c.pages()) seen.push(p.url());
  expect(seen.filter((u) => u.includes(code))).toEqual([]);
}

test.beforeEach(() => {
  seen.length = 0;
});

test("create, join, message both ways; the contact closes the tab and comes back", async ({ browser }) => {
  const [p1, p2, code] = await startPair(browser);
  await send(p1, p2, "hello from the creator");
  await send(p2, p1, "hello from the joiner");

  // View once works once the contact is here, with its D13 copy, then off again.
  await p1.getByRole("button", { name: "View once" }).click();
  await expect(p1.getByText("View once: their BRNR deletes it 2 seconds after it shows on their screen.", { exact: false })).toBeVisible();
  await p1.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(p1.getByRole("button", { name: "View once" })).toHaveAttribute("aria-pressed", "false");

  // Close the tab, reopen from the same browser: the local seat rejoins.
  const ctx2 = p2.context();
  await p2.close();
  const p2b = await ctx2.newPage();
  await p2b.goto(`/c#${code}`);
  await expect(p2b).toHaveURL(/\/chat$/);
  await expect(status(p2b)).toHaveText("Encrypted", { timeout: 15_000 });
  await send(p2b, p1, "back again");
  await expect(p1.getByText("This chat already has two people.")).toHaveCount(0);
  auditUrls(code);
});

test("the waiting room pins the code card, then the joined row lands on both sides (L3, O6)", async ({ browser }) => {
  const [p1, code] = await create(browser);
  const groups = code.match(/.{4}/g)!.join(" ");
  await expect(p1).toHaveTitle("Waiting · BRNR");
  // Opt in to the join notification; record what the page shows.
  await p1.evaluate(() => {
    const w = window as unknown as { __notes: string[] };
    w.__notes = [];
    const orig = ServiceWorkerRegistration.prototype.showNotification;
    ServiceWorkerRegistration.prototype.showNotification = function (title: string, o?: NotificationOptions) {
      w.__notes.push(`${title}|${o?.body ?? ""}`);
      return orig.call(this, title, o);
    };
  });
  for (const t of ["first queued", "second queued"]) {
    await p1.getByLabel("Message input").fill(t);
    await p1.getByLabel("Message input").press("Enter");
  }
  const card = p1.getByRole("region", { name: "Your code" });
  await expect(card).toBeVisible();
  await expect(card.locator("[data-code]")).toHaveText(groups);
  expect(await card.locator("[data-code]").evaluate((el) => getComputedStyle(el).userSelect)).not.toBe("none");
  // The QR stays hidden until asked for, at every width.
  await expect(card.getByRole("img", { name: "QR code of the invite link" })).toBeHidden();
  await card.getByRole("button", { name: "Show QR code" }).click();
  await expect(card.getByRole("img", { name: "QR code of the invite link" })).toBeVisible();
  await expect(card.getByText("The first person to join with this link gets the seat.", { exact: false })).toBeVisible();
  await card.getByRole("button", { name: "Share link" }).click();
  await expect(p1.getByText("Link copied")).toBeVisible();
  expect(await p1.evaluate(() => navigator.clipboard.readText())).toBe(`${new URL(p1.url()).origin}/c#${code}.24h`);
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
  await expect(p1.locator(".joined-row")).toContainText("Your contact is here. 2 messages sent.", { timeout: 3_000 });
  await expect(p2.locator(".joined-row")).toContainText("You joined the chat.", { timeout: 3_000 });
  expect(Date.now() - joinedAt).toBeLessThan(3_000);
  await expect(p1.locator(".joined-row s")).toHaveText(groups);
  await expect(card).toHaveCount(0);
  await expect(p1.getByText("Your contact joined", { exact: true })).toHaveCount(0); // no toast (UX-24)
  await expect.poll(() => p1.evaluate(() => (window as unknown as { __notes: string[] }).__notes)).toEqual([
    "Your contact joined|Your chat is ready.",
  ]);
  await expect(p2.getByText("second queued")).toBeVisible({ timeout: 10_000 });
  await p2.getByLabel("Message input").fill("hello while hidden");
  await p2.getByLabel("Message input").press("Enter");
  await expect(p1).toHaveTitle("(1) BRNR", { timeout: 10_000 });
  await hide(p1, false);
  await expect(p1).toHaveTitle("Contact joined · BRNR");
  await expect(status(p1)).toHaveText("Encrypted");

  await p1.getByRole("button", { name: "Compare safety numbers" }).click();
  await expect(p1.getByRole("dialog", { name: "Safety number" })).toBeVisible();
  auditUrls(code);
});

test("the code card stays through a reconnect and never hides the composer on a short screen (L3)", async ({ browser }) => {
  const [p1, code] = await create(browser);
  const card = p1.getByRole("region", { name: "Your code" });
  await p1.context().setOffline(true);
  await expect(status(p1)).not.toHaveText("Waiting for your contact", { timeout: 30_000 });
  await expect(card).toBeVisible();
  await p1.context().setOffline(false);
  await expect(status(p1)).toHaveText("Waiting for your contact", { timeout: 15_000 });
  // Landscape phone height, QR open.
  await p1.setViewportSize({ width: 844, height: 390 });
  await card.getByRole("button", { name: "Show QR code" }).click();
  await expect(p1.getByLabel("Message input")).toBeInViewport();
  auditUrls(code);
});

test("the same chat in two tabs shows one composer, and the second can take over", async ({ browser }) => {
  const [p1, , code] = await startPair(browser);
  const tab2 = await p1.context().newPage();
  await tab2.goto(`/c#${code}`);
  await expect(tab2.getByText("This chat is open in another tab.")).toBeVisible({ timeout: 10_000 });
  const composers = async () =>
    (await p1.getByLabel("Message input").count()) + (await tab2.getByLabel("Message input").count());
  expect(await composers()).toBe(1);

  await tab2.getByRole("button", { name: "Use it here" }).click();
  await expect(status(tab2)).toHaveText("Encrypted", { timeout: 15_000 });
  await expect(p1.getByText("Moved to another tab.")).toBeVisible({ timeout: 10_000 });
  expect(await composers()).toBe(1);
  auditUrls(code);
});

test("a third person gets a refusal with no composer", async ({ browser }) => {
  const [, , code] = await startPair(browser);
  const p3 = await openPage(browser);
  await join(p3, code);
  await expect(p3.getByRole("heading", { name: "This chat already has two people." })).toBeVisible({ timeout: 10_000 });
  await expect(p3.getByRole("heading", { name: "This chat already has two people." })).toBeFocused();
  await expect(p3.getByLabel("Message input")).toHaveCount(0);
  auditUrls(code);
});

test("a typo code finds nothing, and opening a link without tapping takes no seat", async ({ browser }) => {
  const [, code] = await create(browser);
  const typo = code.slice(0, 11) + (code[11] === "0" ? "1" : "0");

  const p2 = await openPage(browser);
  await p2.goto("/");
  await p2.getByLabel("Have a code or link?").fill(typo);
  await p2.getByRole("button", { name: "Join", exact: true }).click();
  await expect(p2.getByText("No chat with that code. Check it with your contact.")).toBeVisible();

  // Someone opens the link but never taps Join.
  const lurker = await openPage(browser);
  await lurker.goto(`/c#${code}`);
  await expect(lurker.getByRole("button", { name: "Join this chat" })).toBeVisible();
  await lurker.waitForTimeout(1_000);

  // The seat is still free: the real contact joins from the code field.
  await p2.getByLabel("Have a code or link?").fill(code);
  await p2.getByRole("button", { name: "Join", exact: true }).click();
  await expect(p2).toHaveURL(/\/chat$/);
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 15_000 });
  auditUrls(code);
  auditUrls(typo);
});

test("messages written before the contact joins arrive in order when they do (D8)", async ({ browser }) => {
  const [p1, code] = await create(browser);
  for (const t of ["queued one", "queued two", "queued three"]) {
    await p1.getByLabel("Message input").fill(t);
    await p1.getByLabel("Message input").press("Enter");
  }
  await expect(p1.getByText("Sends when they join")).toHaveCount(3);
  await p1.waitForTimeout(20_000);

  const p2 = await openPage(browser);
  await join(p2, code);
  await expect(p2.getByText("queued three")).toBeVisible({ timeout: 20_000 });
  const order = await p2.locator(".bubble").allTextContents();
  expect(order.filter((t) => t.startsWith("queued"))).toEqual(["queued one", "queued two", "queued three"]);
  await expect(p1.getByText("Sends when they join")).toHaveCount(0);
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
  await expect(p2.getByText("delete me later")).toHaveCount(0);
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
  await back.goto(`/c#${code}`);
  await expect(back.getByRole("heading", { name: "This chat burned." })).toBeVisible({ timeout: 15_000 });
  await expect(back.getByText("You were both away for 10 minutes.")).toBeVisible();
  auditUrls(code);
});

test("wipe resolves on the server ack and both see who wiped (P-A2)", async ({ browser }) => {
  const [p1, p2, code] = await startPair(browser);
  await send(p1, p2, "wipe me");

  await p1.getByRole("button", { name: "More options" }).click();
  await p1.getByRole("menuitem", { name: "Wipe chat" }).click();
  await p1.getByRole("dialog").getByRole("button", { name: "Wipe chat" }).click();
  const sentAt = Date.now();
  await p1.getByRole("button", { name: "Yes, wipe it for both" }).click();

  await expect(p1.getByRole("heading", { name: "You wiped this chat" })).toBeVisible({ timeout: 2_000 });
  expect(Date.now() - sentAt).toBeLessThan(2_000);
  await expect(p2.getByRole("heading", { name: "Your contact wiped this chat" })).toBeVisible({ timeout: 2_000 });
  await expect(p1.getByText("Couldn't wipe the chat")).toHaveCount(0);
  auditUrls(code);
});

test("a wipe the server never confirms keeps the chat and says so (P-A2, D11)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  await send(p1, p2, "still here");

  await p1.context().setOffline(true);
  await expect(status(p1)).not.toHaveText("Encrypted", { timeout: 30_000 });
  await p1.getByRole("button", { name: "More options" }).click();
  await p1.getByRole("menuitem", { name: "Wipe chat" }).click();
  await p1.getByRole("dialog").getByRole("button", { name: "Wipe chat" }).click();
  await p1.getByRole("button", { name: "Yes, wipe it for both" }).click();

  await expect(p1.getByText("Couldn't wipe the chat. Check your connection, then try again.")).toBeVisible({ timeout: 10_000 });
  await expect(p1.getByText("still here")).toBeVisible();
  await expect(p2.getByRole("heading", { name: /wiped this chat/ })).toHaveCount(0);
});

test("a chat survives token expiry, going offline and a reload (#1)", async ({ browser }) => {
  test.setTimeout(8 * 60_000);
  const [p1, p2, code] = await startPair(browser);
  await send(p1, p2, "before the wait");

  // Idle past three 60 s access-token lifetimes, then drop the network.
  await p1.waitForTimeout(3 * 60_000);
  await p1.context().setOffline(true);
  await expect(status(p1)).not.toHaveText("Encrypted", { timeout: 30_000 });
  await p1.waitForTimeout(90_000);
  await p1.context().setOffline(false);

  await expect(status(p1)).toHaveText("Encrypted", { timeout: 10_000 });
  await send(p1, p2, "after offline");
  await send(p2, p1, "reply after offline");

  await p1.reload();
  await expect(status(p1)).toHaveText("Encrypted", { timeout: 10_000 });
  await send(p1, p2, "after reload");
  auditUrls(code);
});
