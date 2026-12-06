import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { copyInviteLink, PREFS_KEY } from "./helpers";

// Chaos and resilience on the local test stack (scripts/e2e-stack.sh: both Workers in one
// `wrangler dev` on :4175). Opt-in: these restart the stack, once keeping its storage and once
// wiping it. Only the test stack's own storage (brnr-web/.e2e/persist) is touched.
// Run (stack started): E2E_LOCAL_STACK=1 E2E_CHAOS=1 E2E_BASE_URL=http://127.0.0.1:4175 npx playwright test tests/e2e/12-chaos.spec.ts --project=chromium
test.skip(process.env.E2E_LOCAL_STACK !== "1" || process.env.E2E_CHAOS !== "1", "needs the local stack and E2E_CHAOS=1");
test.describe.configure({ timeout: 180_000 });

const stack = (cmd: string) => execFileSync("bash", [resolve(process.cwd(), "../scripts/e2e-stack.sh"), cmd], { stdio: "pipe" });
const status = (p: Page) => p.locator(".chat-header-phase");
const contexts: BrowserContext[] = [];
let ip = 0;

async function openPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ extraHTTPHeaders: { "cf-connecting-ip": `10.66.${ip >> 8}.${ip++ & 255}` } });
  contexts.push(ctx);
  await ctx.addInitScript((key: string) => localStorage.setItem(key, JSON.stringify({ themeMode: "dark", showReadReceipts: true })), PREFS_KEY);
  return ctx.newPage();
}

async function pair(browser: Browser, setup?: (p: Page) => Promise<void>): Promise<[Page, Page]> {
  const p1 = await openPage(browser);
  const p2 = await openPage(browser);
  if (setup) for (const p of [p1, p2]) await setup(p);
  await p1.goto("/");
  await p1.getByRole("button", { name: "Start a chat" }).click();
  await expect(status(p1)).toHaveText("Waiting for them to join", { timeout: 30_000 });
  await p2.goto(await copyInviteLink(p1));
  await p2.getByRole("button", { name: "Join this chat" }).click();
  await expect(status(p1)).toHaveText("Encrypted", { timeout: 30_000 });
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 30_000 });
  return [p1, p2];
}

async function send(from: Page, text: string) {
  await from.getByLabel("Message input").fill(text);
  await from.getByRole("button", { name: "Send message" }).click();
}

test.afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close();
});

test.afterAll(() => {
  // Whatever happened, leave the stack running for the next spec.
  try {
    execFileSync("curl", ["-sf", "http://127.0.0.1:4175/v1/health"], { stdio: "pipe" });
  } catch {
    stack("restart");
  }
});

test("the backend restarts mid-chat: a message sent while it's down arrives once, and the chat resumes", async ({ browser }) => {
  const [p1, p2] = await pair(browser);
  await send(p1, "before the restart");
  await expect(p2.getByText("before the restart")).toBeVisible({ timeout: 15_000 });

  stack("stop");
  await expect(status(p1)).not.toHaveText("Encrypted", { timeout: 30_000 });
  await send(p1, "while it was down");
  stack("restart");

  await expect(status(p1)).toHaveText("Encrypted", { timeout: 60_000 });
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 60_000 });
  await expect(p2.getByText("while it was down")).toHaveCount(1, { timeout: 30_000 });
  await expect(p2.getByText("before the restart")).toHaveCount(1);
  await send(p2, "after the restart");
  await expect(p1.getByText("after the restart")).toHaveCount(1, { timeout: 15_000 });
  // No duplicate on the sender's side either.
  await expect(p1.getByText("while it was down")).toHaveCount(1);
});

test("the backend loses its storage: the chat is gone, and both sides say so instead of hanging", async ({ browser }) => {
  const [p1, p2] = await pair(browser);
  await send(p1, "about to vanish");
  await expect(p2.getByText("about to vanish")).toBeVisible({ timeout: 15_000 });

  stack("reset");
  // Each side reconnects, its rejoin is refused (the chat no longer exists), and it shows a
  // final screen with no composer.
  for (const p of [p1, p2]) {
    await expect(p.getByRole("heading", { name: /This chat is gone|This chat doesn't exist|ended/ })).toBeVisible({ timeout: 90_000 });
    await expect(p.getByLabel("Message input")).toHaveCount(0);
  }
  // A new chat works straight away.
  const [p3, p4] = await pair(browser);
  await send(p3, "a fresh chat");
  await expect(p4.getByText("a fresh chat")).toBeVisible({ timeout: 15_000 });
});

test("a phone offline for 30 s gets what it missed, and its own queued message goes once", async ({ browser }) => {
  const [p1, p2] = await pair(browser);
  await p2.context().setOffline(true);
  await send(p1, "sent while you were away");
  await send(p2, "typed while offline");
  await p2.waitForTimeout(30_000); // the outage itself
  await p2.context().setOffline(false);
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 60_000 });
  await expect(p2.getByText("sent while you were away")).toHaveCount(1, { timeout: 30_000 });
  await expect(p1.getByText("typed while offline")).toHaveCount(1, { timeout: 30_000 });
  await expect(p2.getByText("typed while offline")).toHaveCount(1);
});

test("slow 3G: create, join and a message each way still work", async ({ browser }) => {
  const throttle = async (p: Page) => {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Network.enable");
    // Chrome DevTools' "Slow 3G": 400 ms RTT, ~50 kB/s down, ~50 kB/s up.
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 50_000 });
  };
  const [p1, p2] = await pair(browser, throttle);
  await send(p1, "slow hello");
  await expect(p2.getByText("slow hello")).toBeVisible({ timeout: 30_000 });
  await send(p2, "slow reply");
  await expect(p1.getByText("slow reply")).toBeVisible({ timeout: 30_000 });
});

test("clocks 2 h fast and 2 h slow: messages arrive, don't burn early, and the chat end reads right", async ({ browser }) => {
  const H = 3_600_000;
  let n = 0;
  const skew = async (p: Page) => {
    // Time runs normally from a wrong start, as on a phone with the wrong clock.
    await p.clock.install({ time: Date.now() + (n++ === 0 ? 2 * H : -2 * H) });
  };
  const [p1, p2] = await pair(browser, skew);
  await send(p1, "from the fast clock");
  await expect(p2.getByText("from the fast clock")).toBeVisible({ timeout: 15_000 });
  await send(p2, "from the slow clock");
  await expect(p1.getByText("from the slow clock")).toBeVisible({ timeout: 15_000 });
  for (const p of [p1, p2]) {
    await expect(p.locator(".bubble").first()).toHaveAttribute("data-step", "0");
    // On a wide screen the end is a line in the chat's rail (79a78e5), no longer a button.
    await expect(p.getByRole("complementary", { name: "Chat details" }).getByText(/^Ends in (23|24) h/)).toBeVisible();
  }
});
