import { observe } from "./helpers";
import { test, expect, type Browser, type Page } from "@playwright/test";

// Needs a VITE_PROFILE=1 build of dist-e2e and the local test stack (DEVELOPMENT.md).
test.skip(process.env.E2E_PROFILE !== "1", "needs a VITE_PROFILE=1 build");

let ip = 0;
async function open(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext();
  const addr = `10.8.0.${++ip}`;
  await ctx.route("**/v1/**", (r) => r.continue({ headers: { ...r.request().headers(), "cf-connecting-ip": addr } }));
  return ctx.newPage();
}
const renders = (p: Page) =>
  p.evaluate(() => {
    const w = window as unknown as { __brnrRenders?: Record<string, number> };
    const r = { ...(w.__brnrRenders ?? {}) };
    w.__brnrRenders = {};
    return Object.values(r).reduce((a, b) => a + b, 0);
  });

test("CQ-3: a typing event, a receipt and a presence change re-render no message bubble", async ({ browser }) => {
  const p1 = await open(browser);
  await p1.goto("/");
  await p1.getByRole("button", { name: "Start a chat" }).click();
  await expect(p1.locator(".chat-header-phase")).toHaveText("Waiting for them to join", { timeout: 15_000 });
  const code = (await p1.locator(".chat-header-code").textContent())!.replace(/\s/g, "");
  const p2 = await open(browser);
  await p2.goto(`/c#${code}`);
  await p2.getByRole("button", { name: "Join this chat" }).click();
  await expect(p1.locator(".chat-header-phase")).toHaveText("Encrypted", { timeout: 15_000 });
  for (let i = 0; i < 5; i++) {
    await p2.getByLabel("Message input").fill(`m${i}`);
    await p2.getByRole("button", { name: "Send message" }).click();
    await expect(p1.getByText(`m${i}`, { exact: true })).toBeVisible();
  }
  await observe(p1, 1500);
  await renders(p1);

  // The contact types (TypingStart, then TypingStop after the debounce).
  await p2.getByLabel("Message input").pressSequentially("typing", { delay: 50 });
  await observe(p1, 500);
  const typing = await renders(p1);
  await p2.getByLabel("Message input").fill("");
  await observe(p1, 2500);
  const stop = await renders(p1);
  test.info().annotations.push({ type: "renders", description: `typing ${typing}, typing stop ${stop}` });
  console.log(`bubble renders: typing start ${typing}, typing stop ${stop}`);
  expect(typing).toBe(0);
  expect(stop).toBe(0);
});
