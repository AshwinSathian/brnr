import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PREFS_KEY, observe } from "./helpers";

// Drops (docs/plans/drops/PLAN.md) against the local test stack: a contact link that starts a
// real chat, a request link answered once, a note read once, and links that are damaged or
// paused. Never against production.
test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");

const PERSIST = fileURLToPath(new URL("../../.e2e/persist", import.meta.url));
const HARNESS = new URL("../../../brnr-worker/test/harness.mjs", import.meta.url).href;
const serverStored = (needles: Record<string, string>): string[] =>
  JSON.parse(
    execFileSync(
      "node",
      ["--input-type=module", "-e", `import { search } from ${JSON.stringify(HARNESS)}; console.log(JSON.stringify(search(process.argv[1], JSON.parse(process.argv[2]))))`, PERSIST, JSON.stringify(needles)],
      { encoding: "utf8" },
    ),
  ) as string[];

/** Everything that left or reached a page, as text: a secret must never be in it. */
const seen: string[] = [];
const sockets = new Map<Page, number>();
const contexts: BrowserContext[] = [];
let ipSeq = 0;
const ipRun = Math.floor(Math.random() * 256);

async function openPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 760 }, extraHTTPHeaders: { "cf-connecting-ip": `10.17.${ipRun}.${ipSeq++ & 255}` } });
  contexts.push(ctx);
  await ctx.addInitScript((key: string) => {
    localStorage.setItem(key, JSON.stringify({ themeMode: "dark", showReadReceipts: true }));
    const w = window as unknown as { __copied?: string };
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = (t: string) => {
      w.__copied = t;
      return write(t).catch(() => undefined);
    };
  }, PREFS_KEY);
  ctx.on("request", (r) => seen.push(`${r.url().split("#")[0]} ${r.postData() ?? ""}`));
  const p = await ctx.newPage();
  sockets.set(p, 0);
  p.on("websocket", (ws) => {
    sockets.set(p, (sockets.get(p) ?? 0) + 1);
    ws.on("framesent", (f) => seen.push(String(f.payload)));
    ws.on("framereceived", (f) => seen.push(String(f.payload)));
  });
  return p;
}

test.beforeEach(() => {
  seen.length = 0;
  sockets.clear();
});

test.afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close();
});

const copied = (p: Page) => p.evaluate(() => (window as unknown as { __copied?: string }).__copied ?? "");
const path = (url: string) => {
  const u = new URL(url);
  return u.pathname + u.hash;
};
const status = (p: Page) => p.locator(".chat-header-phase");

/** Copies the first link in a section of /links and returns it as a path with its fragment. */
async function copyFrom(p: Page, section: string): Promise<string> {
  await p.getByRole("region", { name: section }).getByRole("button", { name: /^Copy / }).first().click();
  await expect.poll(() => copied(p)).not.toBe("");
  const link = path(await copied(p));
  await p.evaluate(() => delete (window as unknown as { __copied?: string }).__copied);
  return link;
}

test("contact link: a visitor starts a chat, the owner opens the knock and both talk", async ({ browser }) => {
  const owner = await openPage(browser);
  await owner.goto("/");
  await owner.getByRole("link", { name: /Contact links/ }).click();
  await expect(owner).toHaveURL(/\/links$/);
  await owner.getByLabel("New contact link").fill("Bike listing");
  await owner.getByRole("button", { name: "Make", exact: true }).click();
  await expect(owner.getByText("Bike listing", { exact: true })).toBeVisible();
  // A fresh link shows its QR straight away.
  await expect(owner.getByRole("img", { name: "QR code for Bike listing" })).toBeVisible();
  const link = await copyFrom(owner, "Contact links");
  expect(link).toMatch(/^\/a#[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/);

  const visitor = await openPage(browser);
  await visitor.goto(link);
  await expect(visitor.getByRole("heading", { name: "Start a private chat with whoever shared this link" })).toBeVisible();
  // Opening the page started nothing: no chat, no socket.
  await observe(visitor, 1_000);
  expect(sockets.get(visitor)).toBe(0);
  const note = "Is the bike still for sale?";
  await visitor.getByLabel("First message (optional)").fill(note);
  await visitor.getByRole("button", { name: "Start the chat" }).click();
  await expect(visitor).toHaveURL(/\/chat$/);
  await expect(visitor.getByText("They've been told. They join here when they open it.")).toBeVisible({ timeout: 15_000 });

  await owner.reload();
  const knock = owner.getByRole("list", { name: "Chats waiting for you" }).getByRole("listitem");
  await expect(knock).toContainText(`“${note}”`);
  await expect(knock).toContainText("Via Bike listing");
  await knock.getByRole("button", { name: "Open chat" }).click();
  await owner.getByRole("button", { name: "Join this chat" }).click();
  await expect(owner).toHaveURL(/\/chat$/);
  for (const p of [owner, visitor]) await expect(status(p)).toHaveText("Encrypted", { timeout: 15_000 });
  await owner.getByLabel("Message input").fill("Yes, come see it");
  await owner.getByRole("button", { name: "Send message" }).click();
  await expect(visitor.getByText("Yes, come see it")).toBeVisible({ timeout: 10_000 });

  // The knock was taken: a reload of /links shows nothing waiting.
  await owner.goto("/links");
  await expect(owner.getByText("Bike listing", { exact: true })).toBeVisible();
  await expect(owner.getByRole("list", { name: "Chats waiting for you" })).toHaveCount(0);
  // The first message travelled sealed: never in clear on the wire or in the server's storage.
  expect(seen.filter((s) => s.includes(note))).toEqual([]);
  expect(serverStored({ note })).toEqual([]);
});

test("contact link: paused, a visitor is told and nothing is started", async ({ browser }) => {
  const owner = await openPage(browser);
  await owner.goto("/links");
  await owner.getByLabel("New contact link").fill("Profile");
  await owner.getByRole("button", { name: "Make", exact: true }).click();
  const link = await copyFrom(owner, "Contact links");
  await owner.getByRole("button", { name: "Pause" }).click();
  await expect(owner.getByText("(paused)")).toBeVisible();

  const visitor = await openPage(browser);
  await visitor.goto(link);
  await expect(visitor.getByRole("heading", { name: "This contact link is paused." })).toBeVisible();
  expect(sockets.get(visitor)).toBe(0);
});

test("request link: answered once, opened once by its owner, never in clear on the wire", async ({ browser }) => {
  const owner = await openPage(browser);
  await owner.goto("/links");
  const ask = owner.getByRole("region", { name: "Ask for a secret" });
  await ask.getByLabel("What are you asking for?").fill("Wi-Fi password");
  await ask.getByRole("button", { name: "Make request link" }).click();
  const link = await copyFrom(owner, "Ask for a secret");
  expect(link).toMatch(/^\/r#[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]+$/);

  const secret = `correct horse battery ${Date.now()}`;
  const friend = await openPage(browser);
  await friend.goto(link);
  await expect(friend.getByRole("heading", { name: "Someone asked you for: Wi-Fi password" })).toBeVisible();
  await friend.getByLabel("Your answer").fill(secret);
  await friend.getByRole("button", { name: "Send" }).click();
  await expect(friend.getByRole("heading", { name: "Sent." })).toBeVisible();

  // A second visit finds it answered.
  const again = await openPage(browser);
  await again.goto(link);
  await expect(again.getByRole("heading", { name: "Someone already answered this request." })).toBeVisible();

  await ask.getByRole("button", { name: "Open the answer" }).click({ timeout: 15_000 });
  await expect(ask.getByText(secret)).toBeVisible();
  expect(seen.filter((s) => s.includes(secret))).toEqual([]);
  expect(serverStored({ secret })).toEqual([]);
});

test("note: checked on open, read once on tap, then gone for everyone", async ({ browser }) => {
  const owner = await openPage(browser);
  await owner.goto("/links");
  const send = owner.getByRole("region", { name: "Send a note that burns" });
  const text = `door code 4471 · ${Date.now()}`;
  await send.getByLabel("Note").fill(text);
  await send.getByRole("button", { name: "Make note link" }).click();
  const link = await copyFrom(owner, "Send a note that burns");
  expect(link).toMatch(/^\/s#[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/);

  // A previewer that loads the page without tapping doesn't burn it.
  const preview = await openPage(browser);
  await preview.goto(link);
  await expect(preview.getByRole("heading", { name: "Someone sent you a note" })).toBeVisible();

  const reader = await openPage(browser);
  await reader.goto(link);
  await reader.getByRole("button", { name: "Read the note" }).click();
  await expect(reader.getByText(text)).toBeVisible();
  // The key leaves the address bar once shown.
  expect(new URL(reader.url()).hash).toBe("");

  const late = await openPage(browser);
  await late.goto(link);
  await expect(late.getByRole("heading", { name: "This note is gone." })).toBeVisible();
  expect(seen.filter((s) => s.includes(text))).toEqual([]);
  expect(serverStored({ text })).toEqual([]);
});

test("damaged links say so and call nothing", async ({ browser }) => {
  const p = await openPage(browser);
  for (const [url, heading] of [
    ["/r#nope", "This link is damaged."],
    ["/s#nope.nope", "This link is damaged."],
    ["/a#nope", "This link is damaged."],
  ] as const) {
    const before = seen.length;
    await p.goto(url);
    await expect(p.getByRole("heading", { name: heading })).toBeVisible();
    expect(seen.slice(before).filter((s) => s.includes("/v1/"))).toEqual([]);
  }
});
