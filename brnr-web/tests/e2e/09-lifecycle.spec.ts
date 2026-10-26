import { test, expect, type Browser, type Page } from "@playwright/test";
import { PREFS_KEY } from "./helpers";

// Real sockets against the local test stack (DEVELOPMENT.md, "Live dist"):
// dist-e2e on :4175 and the test API with JWT_ACCESS_TTL_SEC=60. Never
// against production.
test.skip(process.env.E2E_LOCAL_STACK !== "1", "needs the local test stack");

const status = (p: Page) => p.getByText(/^(Encrypted|Connected|Connecting…|Disconnected|Can't reach BRNR)$/).first();

async function openPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.addInitScript((key: string) => {
    localStorage.setItem(key, JSON.stringify({ themeMode: "dark", showReadReceipts: true, onboardingCompleted: true }));
  }, PREFS_KEY);
  return page;
}

/** Creator starts a chat, contact joins via the share link; both reach "Encrypted". */
async function startPair(browser: Browser): Promise<[Page, Page, string]> {
  const p1 = await openPage(browser);
  await p1.goto("/");
  await p1.getByRole("button", { name: "Start a chat" }).click();
  const codeText = await p1.locator("p").filter({ hasText: /^[A-Z0-9]{4} · [A-Z0-9]{4} · [A-Z0-9]{4}$/ }).textContent();
  const chatId = (codeText ?? "").replace(/ · /g, "").toLowerCase();
  await p1.locator("button", { hasText: /enter chat/i }).click();
  await expect(p1).toHaveURL(`/chat/${chatId}`);

  const p2 = await openPage(browser);
  await p2.goto(`/?c=${chatId}`);
  await expect(p2).toHaveURL(`/chat/${chatId}`);
  await expect(status(p1)).toHaveText("Encrypted", { timeout: 15_000 });
  await expect(status(p2)).toHaveText("Encrypted", { timeout: 15_000 });
  return [p1, p2, chatId];
}

async function send(from: Page, to: Page, text: string) {
  await from.getByLabel("Message input").fill(text);
  await from.getByLabel("Message input").press("Enter");
  await expect(to.getByText(text)).toBeVisible({ timeout: 10_000 });
}

test("a chat survives token expiry, going offline and a reload (#1)", async ({ browser }) => {
  test.setTimeout(8 * 60_000);
  const [p1, p2] = await startPair(browser);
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
});

test("wipe resolves on the server ack and shows the wiped screen (P-A2)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  await send(p1, p2, "wipe me");

  await p1.getByRole("button", { name: "More options" }).click();
  await p1.getByRole("button", { name: "Wipe chat" }).click();
  await p1.getByRole("button", { name: "Wipe chat" }).last().click();
  const sentAt = Date.now();
  await p1.getByRole("button", { name: "Yes, wipe it for both" }).click();

  await expect(p1.getByText("This chat is gone.")).toBeVisible({ timeout: 2_000 });
  expect(Date.now() - sentAt).toBeLessThan(2_000);
  await expect(p2.getByText("This chat is gone.")).toBeVisible({ timeout: 2_000 });
  await expect(p1.getByText("Couldn't wipe the chat")).toHaveCount(0);
});

test("a wipe the server never confirms keeps the chat and says so (P-A2, D11)", async ({ browser }) => {
  const [p1, p2] = await startPair(browser);
  await send(p1, p2, "still here");

  await p1.context().setOffline(true);
  await expect(status(p1)).not.toHaveText("Encrypted", { timeout: 30_000 });
  await p1.getByRole("button", { name: "More options" }).click();
  await p1.getByRole("button", { name: "Wipe chat" }).click();
  await p1.getByRole("button", { name: "Wipe chat" }).last().click();
  await p1.getByRole("button", { name: "Yes, wipe it for both" }).click();

  await expect(p1.getByText("Couldn't wipe the chat. Check your connection, then try again.")).toBeVisible({ timeout: 10_000 });
  await expect(p1.getByText("This chat is gone.")).toHaveCount(0);
  await expect(p1.getByText("still here")).toBeVisible();
  await expect(p2.getByText("This chat is gone.")).toHaveCount(0);
});
