import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PREFS_KEY, observe } from "./helpers";

// Protocol 3 (brnr-e2ee 2.0) against the local test stack (DEVELOPMENT.md, "Local test stack"):
// the invite in the link's fragment, the joiner's founding, and links that are cut or damaged.
// Never against production.
test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");

const status = (p: Page) => p.locator(".chat-header-phase");
// The couldn't-connect notice on each side. Only the creator can start the new chat that both need.
const CREATOR_STUCK = "They joined, but the chat couldn't connect. Start a new chat and send them the new link.";
const JOINER_STUCK = "Couldn't connect to them. Ask them to start a new chat and send you a new link.";
/** The stack's Durable Object files (scripts/e2e-stack.sh): everything the server stored. */
const PERSIST = fileURLToPath(new URL("../../.e2e/persist", import.meta.url));
const HARNESS = new URL("../../../brnr-worker/test/harness.mjs", import.meta.url).href;
/** C2's search (brnr-worker/test/harness.mjs): each needle as UTF-8, hex and base64(url) at every offset. */
const serverStored = (needles: Record<string, string>): string[] =>
  JSON.parse(
    execFileSync(
      "node",
      ["--input-type=module", "-e", `import { search } from ${JSON.stringify(HARNESS)}; console.log(JSON.stringify(search(process.argv[1], JSON.parse(process.argv[2]))))`, PERSIST, JSON.stringify(needles)],
      { encoding: "utf8" },
    ),
  ) as string[];
/** The room's name for a chat (cf-backend plan, chat codes decision). */
const roomRefOf = (code: string) => createHash("sha256").update(`brnr-room|${code}`).digest("base64url");

/** Everything that left or reached a page, as text, for the leak test. */
type Seen = { where: string; text: string };
const seen: Seen[] = [];
const sockets = new Map<Page, number>();
const contexts: BrowserContext[] = [];
let ipSeq = 0;
// Per run: a fresh block of addresses, so no run meets the last one's per-IP limit.
const ipRun = Math.floor(Math.random() * 256);

async function openPage(browser: Browser): Promise<Page> {
  const ip = `10.16.${ipRun}.${ipSeq++ & 255}`;
  // Its own connect budget per context, as each phone has behind cloudflared (09-lifecycle).
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 720 }, extraHTTPHeaders: { "cf-connecting-ip": ip } });
  contexts.push(ctx);
  await ctx.addInitScript((key: string) => {
    localStorage.setItem(key, JSON.stringify({ themeMode: "dark", showReadReceipts: true }));
    // Copy link writes here as well as to the clipboard: WebKit has no clipboard permission to
    // read it back. The page's own copy runs unchanged.
    const w = window as unknown as { __copied?: string };
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = (t: string) => {
      w.__copied = t;
      return write(t).catch(() => undefined);
    };
  }, PREFS_KEY);
  // Fragments never leave the browser: Playwright's request URLs have none, but strip to be sure.
  ctx.on("request", (r) => seen.push({ where: "request", text: `${r.url().split("#")[0]} ${JSON.stringify(r.headers())} ${r.postData() ?? ""}` }));
  const p = await ctx.newPage();
  sockets.set(p, 0);
  p.on("console", (m) => seen.push({ where: "console", text: m.text() }));
  p.on("websocket", (ws) => {
    sockets.set(p, (sockets.get(p) ?? 0) + 1);
    seen.push({ where: "ws url", text: ws.url() });
    ws.on("framesent", (f) => seen.push({ where: "ws sent", text: String(f.payload) }));
    ws.on("framereceived", (f) => seen.push({ where: "ws received", text: String(f.payload) }));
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

const codeOf = async (p: Page) => (await p.locator(".chat-header-code").textContent())!.replace(/\s/g, "");
/** The waiting card, named by its heading: it asks for the link, not the code. */
const card = (p: Page) => p.getByRole("region", { name: "Send this link to one person" });

/** The creator's link, read the way a person gets it: Copy link on the waiting card. */
async function copyLink(p: Page): Promise<string> {
  await card(p).getByRole("button", { name: "Copy link" }).click();
  await expect(p.locator(".toast", { hasText: "Link copied" })).toBeVisible({ timeout: 15_000 });
  const url = new URL((await p.evaluate(() => (window as unknown as { __copied?: string }).__copied))!);
  return url.pathname + url.hash;
}

/** A creator with a chat and its link (`/c#<code>.<ttl>.<commitment>.<psk>`). */
async function create(browser: Browser): Promise<{ p1: Page; code: string; link: string; commitment: string; psk: string }> {
  const p1 = await openPage(browser);
  await p1.goto("/");
  await p1.getByRole("button", { name: "Start a chat" }).click();
  await expect(p1).toHaveURL(/\/chat$/);
  await expect(status(p1)).toHaveText("Waiting for them to join", { timeout: 15_000 });
  const code = await codeOf(p1);
  // The code is the card's last line, there to check the right link arrived.
  await expect(card(p1).getByText(/^They'll see the code/)).toHaveText(`They'll see the code ${code.match(/.{4}/g)!.join(" ")}.`);
  const link = await copyLink(p1);
  const [, , commitment, psk] = link.split(".");
  expect(link).toMatch(new RegExp(`^/c#${code}\\.24h\\.[A-Za-z0-9_-]{43}\\.[A-Za-z0-9_-]{43}$`));
  return { p1, code, link, commitment: commitment!, psk: psk! };
}

/** Opens a link and taps Join. */
async function join(p: Page, link: string): Promise<void> {
  await p.goto(link);
  await p.getByRole("button", { name: "Join this chat" }).click();
  await expect(p).toHaveURL(/\/chat$/);
}

const encrypted = async (...ps: Page[]) => {
  for (const p of ps) await expect(status(p)).toHaveText("Encrypted", { timeout: 15_000 });
};

async function send(from: Page, to: Page, text: string) {
  await from.getByLabel("Message input").fill(text);
  await from.getByRole("button", { name: "Send message" }).click();
  await expect(to.getByText(text)).toBeVisible({ timeout: 10_000 });
}

/** A fresh canonical 43-char base64url value (32 random bytes), unlike any real one. */
const otherKey = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32)))
    .toString("base64url");

/** Invite page that must claim nothing: no socket was ever opened (a claim is a hello). */
async function claimsNothing(p: Page) {
  await observe(p, 1_500);
  expect(sockets.get(p)).toBe(0);
  await expect(p.getByRole("button", { name: "Join this chat" })).toHaveCount(0);
}

test("full flow: create, join by link, both ways, reload both, safety numbers match, report", async ({ browser }) => {
  const { p1, link } = await create(browser);
  const p2 = await openPage(browser);
  await join(p2, link);
  await encrypted(p1, p2);
  await send(p1, p2, "from the creator");
  await send(p2, p1, "from the joiner");

  await Promise.all([p1.reload(), p2.reload()]);
  await encrypted(p1, p2);
  await send(p1, p2, "after the reload, creator");
  await send(p2, p1, "after the reload, joiner");

  // Both sides compute the same safety number from the one session.
  const groups = async (p: Page) => {
    await p.getByRole("button", { name: "Safety number: not verified" }).click();
    const d = p.getByRole("dialog", { name: "Safety number" });
    const items = d.getByRole("listitem");
    await expect(items).toHaveCount(12);
    const digits = await items.allTextContents();
    await p.keyboard.press("Escape");
    await expect(d).toBeHidden();
    return digits;
  };
  const a = await groups(p1);
  expect(a.join("")).toMatch(/^\d{60}$/);
  expect(await groups(p2)).toEqual(a);

  // The joiner reports the creator's message; the server checks the disclosure.
  await p2.getByText("after the reload, creator").click({ button: "right" });
  await p2.getByRole("menuitem", { name: "Report" }).click();
  const dialog = p2.getByRole("dialog", { name: "Report this message" });
  // No category is chosen for them: Send waits for one.
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Send report" })).toBeDisabled();
  await dialog.getByRole("radio", { name: "Spam" }).check();
  await dialog.getByRole("button", { name: "Send report" }).click();
  await expect(p2.getByText("Report sent. Thanks for flagging it.")).toBeVisible({ timeout: 10_000 });
});

test("missing psk: refused before any claim, then the real link joins", async ({ browser }) => {
  const { p1, link, psk } = await create(browser);
  const cut = await openPage(browser);
  await cut.goto(link.slice(0, -(psk.length + 1)));
  await expect(cut.getByRole("heading", { name: "This link is cut short." })).toBeVisible();
  await claimsNothing(cut);
  await expect(status(p1)).toHaveText("Waiting for them to join");

  const p2 = await openPage(browser);
  await join(p2, link);
  await encrypted(p1, p2);
});

test("wrong commitment: refused before any claim, and the real joiner still joins", async ({ browser }) => {
  const { p1, code, link, commitment } = await create(browser);
  const bad = await openPage(browser);
  await bad.goto(link.replace(`.${commitment}.`, `.${otherKey()}.`));
  await expect(bad.getByRole("heading", { name: "This link is damaged." })).toBeVisible();
  await claimsNothing(bad);
  await expect(status(p1)).toHaveText("Waiting for them to join");
  expect(await codeOf(p1)).toBe(code);

  const p2 = await openPage(browser);
  await join(p2, link);
  await encrypted(p1, p2);
  await send(p2, p1, "the real one");
});

test("wrong psk: claims the seat but never connects; neither side ends, and both say so after 60 s", async ({ browser }) => {
  test.setTimeout(240_000);
  const { p1, link, psk } = await create(browser);
  const p2 = await openPage(browser);
  // A damaged psk can't be seen before the claim (accepted risk): it takes seat 2.
  await join(p2, link.replace(`.${psk}`, `.${otherKey()}`));
  const present = Date.now();
  for (const p of [p1, p2]) await expect(status(p)).toHaveText("Joined, connecting…", { timeout: 15_000 });
  // No keys yet: the joined row has nothing to compare.
  for (const p of [p1, p2]) await expect(p.getByRole("button", { name: "Compare safety numbers" })).toHaveCount(0);
  await expect(p1.getByText(CREATOR_STUCK)).toHaveCount(0);
  await expect(p2.getByText(JOINER_STUCK)).toHaveCount(0);
  // The joiner is in the field when it turns off: focus moves to the banner that says why.
  await p2.getByLabel("Message input").focus();

  await expect(p1.getByText(CREATOR_STUCK)).toBeVisible({ timeout: 90_000 });
  await expect(p2.getByText(JOINER_STUCK)).toBeVisible({ timeout: 30_000 });
  await expect(p2.locator(".banner").filter({ hasText: JOINER_STUCK })).toBeFocused();
  expect(Date.now() - present).toBeGreaterThan(55_000);
  await expect(p1.getByRole("status").filter({ hasText: CREATOR_STUCK }).getByRole("button", { name: "Start a new chat" })).toBeVisible();
  await expect(p2.getByRole("status").filter({ hasText: JOINER_STUCK }).getByRole("button")).toHaveCount(0);
  // Not an end: both are still in the chat, with no session-lost screen and nothing to compare.
  // Nothing sent here could ever arrive, so the composer says so and takes nothing.
  for (const p of [p1, p2]) {
    await expect(status(p)).toHaveText("Couldn't connect");
    await expect(p.getByLabel("Message input")).toBeDisabled();
    await expect(p.getByLabel("Message input")).toHaveAttribute("placeholder", "This chat can't connect");
    await expect(p.getByRole("button", { name: "Compare safety numbers" })).toHaveCount(0);
    await expect(p.getByText(/can't be shown in this tab/)).toHaveCount(0);
    await expect(p.locator(".chat-page")).toHaveAttribute("data-stuck");
    await expect(p.getByRole("heading", { name: "This chat can't continue here." })).toHaveCount(0);
    await expect(p.getByRole("button", { name: "Safety number: not verified" })).toHaveCount(0);
  }
  // The creator kept its prekey: after a reload it still waits for a founding instead of being lost.
  await p1.reload();
  await expect(status(p1)).toHaveText("Joined, connecting…", { timeout: 15_000 });
  await expect(p1.getByRole("heading", { name: "This chat can't continue here." })).toHaveCount(0);
});

test("no invite leak: the psk and commitment never reach a request, frame, console, storage or history", async ({ browser }) => {
  const { p1, code, link, psk, commitment } = await create(browser);
  const p2 = await openPage(browser);
  await p2.goto(link);
  await p2.getByRole("button", { name: "Join this chat" }).waitFor();
  const stored = (p: Page) =>
    p.evaluate(() =>
      JSON.stringify([history.state, Object.entries(localStorage), Object.entries(sessionStorage)]),
    );
  // Before the tap, the invite is only in the URL's fragment, never in history state or storage.
  seen.push({ where: "joiner storage before join", text: await stored(p2) });
  await p2.getByRole("button", { name: "Join this chat" }).click();
  await expect(p2).toHaveURL(/\/chat$/);
  await encrypted(p1, p2);
  await send(p1, p2, "leak check one");
  await send(p2, p1, "leak check two");
  await p2.reload();
  await encrypted(p2);
  await send(p2, p1, "leak check three");
  for (const [who, p] of [["creator", p1], ["joiner", p2]] as const) {
    seen.push({ where: `${who} storage`, text: await stored(p) });
    seen.push({ where: `${who} url`, text: p.url() });
  }

  const leaks = (secrets: string[]) => seen.filter((s) => secrets.some((x) => s.text.includes(x))).map((s) => s.where);
  expect(seen.filter((s) => s.where.startsWith("ws")).length).toBeGreaterThan(10);
  expect(leaks([psk, commitment])).toEqual([]);
  // Nothing the server stored holds the invite or a message's text (C2's search, on the stack).
  const texts = { one: "leak check one", two: "leak check two", three: "leak check three" };
  expect(serverStored({ psk, commitment, ...texts })).toEqual([]);
  // The search reads the stack's storage: the room's name is there in the clear.
  expect(serverStored({ ref: roomRefOf(code) })).not.toEqual([]);

  // The detector itself: a psk planted in a request body and in a room socket frame (on the
  // app's own origin, as every room socket now is) is caught by the same check.
  await p2.evaluate((planted) => {
    void fetch("/robots.txt", { method: "POST", body: planted }).catch(() => undefined);
    const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/v1/rooms/${"A".repeat(43)}/ws`);
    ws.onopen = () => ws.send(JSON.stringify({ ev: "planted", data: planted }));
  }, psk);
  await expect.poll(() => leaks([psk]).sort()).toEqual(["request", "ws sent"]);
});

test("reload before join: the invite page still joins", async ({ browser }) => {
  const { p1, link } = await create(browser);
  const p2 = await openPage(browser);
  await p2.goto(link);
  await expect(p2.getByRole("button", { name: "Join this chat" })).toBeVisible();
  await p2.reload();
  await expect(p2).toHaveURL(new RegExp(`${link.replace(/\./g, "\\.")}$`)); // fragment kept
  await p2.getByRole("button", { name: "Join this chat" }).click();
  await expect(p2).toHaveURL(/\/chat$/);
  await encrypted(p1, p2);
  await send(p2, p1, "joined after a reload");
});

test("creator offline: away over 60 s, then back; the joiner's message arrives and no couldn't-connect showed", async ({ browser }) => {
  test.setTimeout(240_000);
  const { p1, link } = await create(browser);
  const ctx1 = p1.context();
  await p1.close();

  const p2 = await openPage(browser);
  await join(p2, link);
  await send(p2, p2, "sent while they were away");
  // The creator isn't here: it isn't a failure, so no notice, however long.
  const watch = p2.getByText(JOINER_STUCK);
  for (let waited = 0; waited < 70_000; waited += 5_000) {
    await observe(p2, 5_000);
    await expect(watch).toHaveCount(0);
  }

  // The creator comes back through its own link (the browser holds the seat).
  const p1b = await ctx1.newPage();
  await p1b.goto(link);
  await expect(p1b).toHaveURL(/\/chat$/);
  await encrypted(p1b, p2);
  await expect(p1b.getByText("sent while they were away")).toBeVisible({ timeout: 10_000 });
  await send(p1b, p2, "back now");
  await expect(watch).toHaveCount(0);
  await expect(p1b.getByText(CREATOR_STUCK)).toHaveCount(0);
});

test("session lost: the creator's keys gone, Start a new chat forgets the chat here and sends only its hello", async ({ browser }) => {
  const { p1 } = await create(browser);
  // The prekey is the creator's only way to accept a founding: without it, this chat is lost here.
  const dbs = await p1.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name!).filter((n) => n.startsWith("brnr-chat:"));
    for (const name of names)
      await new Promise<void>((done, fail) => {
        const open = indexedDB.open(name);
        open.onerror = () => fail(open.error ?? new Error("open failed"));
        open.onsuccess = () => {
          const tx = open.result.transaction("prekeys", "readwrite");
          tx.objectStore("prekeys").clear();
          tx.oncomplete = () => {
            open.result.close();
            done();
          };
        };
      });
    return names;
  });
  expect(dbs).toHaveLength(1);
  const sent = seen.length;
  await p1.reload();
  await expect(p1.getByRole("heading", { name: "This chat can't continue here." })).toBeVisible({ timeout: 15_000 });
  await expect(p1.getByText("They won't be told. Start a new chat and send them the new link.", { exact: false })).toBeVisible();
  await expect(p1.getByRole("button", { name: "Leave", exact: true })).toHaveCount(0);
  await p1.getByRole("button", { name: "Start a new chat" }).click();
  await expect(p1).toHaveURL(/\/$/);
  await expect.poll(() => p1.evaluate(async () => (await indexedDB.databases()).filter((d) => d.name!.startsWith("brnr-chat:")).length)).toBe(0);
  // Nothing is sent automatically: after the reload, only the socket's own ping and the hello
  // (JSON frames on the room socket, cf-backend plan).
  const frames = seen.slice(sent).filter((s) => s.where === "ws sent").map((s) => s.text);
  expect(frames.filter((f) => f !== "ping" && !f.includes('"chat:client_hello"'))).toEqual([]);
  expect(frames.filter((f) => f.includes('"chat:client_hello"'))).toHaveLength(1);
});
