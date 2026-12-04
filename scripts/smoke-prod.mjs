#!/usr/bin/env node
// Production smoke: two browsers create a chat, join it, send a message each way and wipe it.
// Usage: node scripts/smoke-prod.mjs [base-url]   (default https://chat.brnr.ashwinsathian.com)
// Exit 0 on pass, 1 on the first failed step. Prints step names only, never the chat code or link.
// Each run creates one real chat (counts against the API's per-IP create limit) and wipes it.
import { chromium } from "playwright";
import { expect } from "@playwright/test";

const base = (process.argv[2] ?? "https://chat.brnr.ashwinsathian.com").replace(/\/$/, "");
const t0 = Date.now();
const step = (name) => console.log(`ok   ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

const browser = await chromium.launch();
let failed = false;
let code = "";
let link = "";
try {
  const [a, b] = await Promise.all([
    browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] }),
    browser.newContext(),
  ]);
  const p1 = await a.newPage();
  const p2 = await b.newPage();
  const phase = (p) => p.locator(".chat-header-phase");

  await p1.goto(`${base}/`);
  await p1.getByRole("button", { name: "Start a chat" }).click();
  await expect(phase(p1)).toHaveText("Waiting for them to join", { timeout: 20_000 });
  code = ((await p1.locator(".chat-header-code").textContent()) ?? "").replace(/\s/g, "");
  if (!/^[0-9a-z]{12}$/.test(code)) throw new Error("no chat code on the creator's screen");
  step("create");

  // Protocol 3 joins only by the creator's whole link: the fragment carries the invite.
  await p1.getByRole("region", { name: "Send this link to one person" }).getByRole("button", { name: "Copy link" }).click({ timeout: 20_000 });
  link = await p1.evaluate(() => navigator.clipboard.readText());
  if (!new URL(link).hash.startsWith(`#${code}.`)) throw new Error("the copied link isn't this chat's invite");
  step("link");

  await p2.goto(link);
  await p2.getByRole("button", { name: "Join this chat" }).click();
  await expect(phase(p1)).toHaveText("Encrypted", { timeout: 20_000 });
  await expect(phase(p2)).toHaveText("Encrypted", { timeout: 20_000 });
  step("join");

  for (const [from, to, text] of [[p1, p2, "smoke one"], [p2, p1, "smoke two"]]) {
    await from.getByLabel("Message input").fill(text);
    await from.getByLabel("Message input").press("Enter");
    await expect(to.getByText(text)).toBeVisible({ timeout: 15_000 });
  }
  step("message both ways");

  // 1280 wide (the default): the actions are in the rail, not the ⋮ menu.
  await p1.getByRole("complementary", { name: "Chat details" }).getByRole("button", { name: "Wipe chat" }).click();
  await p1.getByRole("dialog", { name: "Wipe this chat?" }).getByRole("button", { name: "Wipe chat" }).click();
  await expect(p1.getByRole("heading", { name: "You wiped this chat" })).toBeVisible({ timeout: 15_000 });
  await expect(p2.getByRole("heading", { name: "They wiped this chat" })).toBeVisible({ timeout: 15_000 });
  step("wipe");
  console.log(`PASS ${base}`);
} catch (e) {
  failed = true;
  // A failed goto quotes its URL, and the join URL holds the code.
  let why = String(e?.message ?? e).split("\n")[0] ?? "";
  if (link) why = why.replaceAll(link, "<link>");
  if (code) why = why.replaceAll(code, "<code>").replaceAll(code.match(/.{4}/g).join(" "), "<code>");
  console.error(`FAIL ${base}: ${why}`);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
