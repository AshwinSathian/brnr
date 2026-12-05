import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { PREFS_KEY, chatAction, copyInviteLink, observe } from "./helpers";

// Re-audit 2026-11-07 logic fixes (ZCOR-1, ZCOR-2, ZSEC-2, ZUX-6), with real sockets against the
// local test stack (dist-e2e on :4175 with brnr-worker behind it). Never against production.
test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");

const status = (p: Page) => p.locator(".chat-header-phase");
const contexts: BrowserContext[] = [];
let ipSeq = 0;

async function openPage(browser: Browser): Promise<Page> {
  // Each context is its own client (CF-Connecting-IP), so each has its own rate limits.
  const ip = `10.13.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;
  const ctx = await browser.newContext({ extraHTTPHeaders: { "cf-connecting-ip": ip } });
  contexts.push(ctx);
  await ctx.addInitScript((key: string) => {
    localStorage.setItem(key, JSON.stringify({ themeMode: "dark", showReadReceipts: true }));
  }, PREFS_KEY);
  return ctx.newPage();
}

test.afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close();
});

const codeOf = async (p: Page) => (await p.locator(".chat-header-code").textContent())!.replace(/\s/g, "");

/** Each created chat's whole invite link, by code. */
const links = new Map<string, string>();

async function create(browser: Browser): Promise<[Page, string]> {
  const p1 = await openPage(browser);
  await p1.goto("/");
  await p1.getByRole("button", { name: "Start a chat" }).click();
  await expect(status(p1)).toHaveText("Waiting for them to join", { timeout: 15_000 });
  const code = await codeOf(p1);
  links.set(code, await copyInviteLink(p1));
  return [p1, code];
}

async function join(p: Page, code: string): Promise<void> {
  await p.goto(links.get(code)!);
  await p.getByRole("button", { name: "Join this chat" }).click();
  await expect(p).toHaveURL(/\/chat$/);
}

async function startPair(browser: Browser): Promise<[Page, Page, string]> {
  const [p1, code] = await create(browser);
  const p2 = await openPage(browser);
  await join(p2, code);
  await expect(status(p1)).toHaveText("Encrypted", { timeout: 15_000 });
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 15_000 });
  return [p1, p2, code];
}

test("ZUX-6, ZSEC-2: quick exit lands on a blank page; the invite link from history needs a tap; no database names the code", async ({ browser }) => {
  const [, p2, code] = await startPair(browser);
  await p2.getByLabel("Message input").focus();
  await p2.keyboard.press("Escape");
  await p2.keyboard.press("Escape");
  await expect(p2).toHaveURL("about:blank");
  expect(await p2.title()).toBe("");

  // The link the browser's history kept: the invite page, not the live chat.
  await p2.goto(links.get(code)!);
  await expect(p2.getByRole("button", { name: "Join this chat" })).toBeVisible();
  await observe(p2, 1_000);
  await expect(p2).not.toHaveURL(/\/chat$/);
  await expect(p2.getByLabel("Message input")).toHaveCount(0);
  expect(await p2.evaluate(async (c) => (await indexedDB.databases()).filter((d) => d.name?.includes(c)).length, code)).toBe(0);

  // The tap is still a way back for this browser (the Settings copy says so).
  await p2.getByRole("button", { name: "Join this chat" }).click();
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 15_000 });
});

test("ZCOR-1: a chat wiped while this browser was away leaves Your open chats once the refusal shows", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  await p2.getByRole("button", { name: "Back to start" }).click();
  const list = p2.getByRole("region", { name: "Your open chats" });
  await expect(list.getByRole("listitem")).toHaveCount(1);

  await chatAction(p1, "Wipe chat", "click");
  await p1.getByRole("dialog", { name: "Wipe this chat?" }).getByRole("button", { name: "Wipe chat" }).click();
  await expect(p1.getByRole("heading", { name: "You wiped this chat" })).toBeVisible({ timeout: 5_000 });

  await list.getByRole("button").first().click();
  await expect(p2.getByRole("heading", { name: "They wiped this chat" })).toBeVisible({ timeout: 15_000 });
  await p2.goto("/");
  await expect(p2.getByRole("button", { name: "Start a chat" })).toBeVisible();
  await observe(p2, 500);
  await expect(list).toHaveCount(0);
});

test("ZCOR-2: Use it here takes the other tab's queued messages along, and the contact gets them", async ({ browser }) => {
  const [p1, code] = await create(browser);
  for (const t of ["handed one", "handed two"]) {
    await p1.getByLabel("Message input").fill(t);
    await p1.getByRole("button", { name: "Send message" }).click();
  }
  await expect(p1.getByText("Sends when they join", { exact: true })).toHaveCount(2);

  const tab2 = await p1.context().newPage();
  await tab2.goto(links.get(code)!);
  await tab2.getByRole("button", { name: "Use it here" }).click({ timeout: 10_000 });
  await expect(p1.getByText("Moved to another tab.")).toBeVisible({ timeout: 10_000 });
  await expect(tab2.getByText("Sends when they join", { exact: true })).toHaveCount(2, { timeout: 15_000 });

  const p2 = await openPage(browser);
  await join(p2, code);
  await expect(p2.getByText("handed two")).toBeVisible({ timeout: 20_000 });
  const order = await p2.locator(".bubble").allTextContents();
  expect(order.filter((t) => t.startsWith("handed"))).toEqual(["handed one", "handed two"]);
});
