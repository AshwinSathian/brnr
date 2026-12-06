import { test, expect } from "@playwright/test";
import { goToStart, makeInvite, mockApi, mockChatAvailability, PREFS_KEY, observe } from "./helpers";

test.describe("Start Page", () => {
  test.beforeEach(async ({ page }) => {
    await goToStart(page);
  });

  test("renders the BRNR wordmark as the page heading", async ({ page }) => {
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("BRNR");
  });

  test("says the other person needs no app or account (UX-2)", async ({ page }) => {
    await expect(page.getByText("they join from their browser, without an app or an account.", { exact: false })).toBeVisible();
    await expect(page.getByText("The encryption hasn't been independently audited.", { exact: false })).toBeVisible();
  });

  test("leads with one action; the timer sits under it as four choices (O5, UX-1)", async ({ page }) => {
    const start = page.getByRole("button", { name: "Start a chat" });
    await expect(start).toBeVisible();
    await expect(page.getByText("Messages burn when the chat ends, 24 hours after it starts.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Change" })).toHaveCount(0);
    for (const label of ["1 hour", "4 hours", "24 hours", "Until you both leave"]) {
      await expect(page.getByRole("radio", { name: label, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("radio", { name: "24 hours", exact: true })).toBeChecked();
  });

  for (const [label, line] of [
    ["1 hour", "Messages burn 1 hour after they're sent, or when the chat ends if that's sooner."],
    ["4 hours", "Messages burn 4 hours after they're sent, or when the chat ends if that's sooner."],
    ["Until you both leave", "Gone 10 minutes after you've both left, or 24 hours after it starts."],
  ] as const) {
    test(`the ${label} timer says what it does`, async ({ page }) => {
      await page.getByRole("radio", { name: label, exact: true }).check();
      await expect(page.getByText(line)).toBeVisible();
    });
  }

  test("Start a chat creates the chat on the server and opens /chat, code not in the URL", async ({ page }) => {
    const created = page.waitForRequest((r) => r.url().endsWith("/v1/chats") && r.method() === "POST");
    await page.getByRole("radio", { name: "1 hour" }).check();
    await page.getByRole("button", { name: "Start a chat" }).click();
    const body = (await created).postDataJSON() as Record<string, string>;
    expect(body.chatTtl).toBe("1h");
    expect(body.deviceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.boxPk).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.seatSecretHash).toMatch(/^[a-f0-9]{64}$/);
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.locator('[aria-label="Message input"]')).toBeVisible();
  });

  test("the chat shows the code lowercase in three groups", async ({ page }) => {
    await page.getByRole("button", { name: "Start a chat" }).click();
    await expect(page.locator(".chat-header-code")).toHaveText(/^[0-9a-z]{4} [0-9a-z]{4} [0-9a-z]{4}$/);
  });

  test("one join field, labelled, for a link", async ({ page }) => {
    await expect(page.getByLabel("Have a link?")).toBeVisible();
    await expect(page.getByRole("button", { name: "Join", exact: true })).toBeVisible();
  });

  test("Join with nothing says what to paste, in a status region", async ({ page }) => {
    await page.getByRole("button", { name: "Join", exact: true }).click();
    const status = page.locator("#join-error");
    await expect(status).toHaveAttribute("role", "status");
    await expect(status).toHaveText("That isn't a BRNR link. Paste the whole link you were sent.");
    await expect(page.getByLabel("Have a link?")).toHaveAttribute("aria-invalid", "true");
  });

  test("the field keeps what was pasted as-is: the invite is case-sensitive", async ({ page }) => {
    const field = page.getByLabel("Have a link?");
    await field.fill("https://brnr.ashwinsathian.com/c#ABC123DEF456.1h.AbC");
    await expect(field).toHaveValue("https://brnr.ashwinsathian.com/c#ABC123DEF456.1h.AbC");
    expect(await field.evaluate((el) => getComputedStyle(el).textTransform)).toBe("none");
  });

  test("a pasted link opens its invite page, which checks availability with the code in the body", async ({ page }) => {
    const { code, bundle, link } = makeInvite("aabbccddeeff", "4h");
    await mockChatAvailability(page, "waiting", bundle);
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    await page.getByLabel("Have a link?").fill(`https://brnr.ashwinsathian.com${link}`);
    await observe(page, 500);
    expect(urls.filter((u) => u.includes("availability"))).toEqual([]);
    const req = page.waitForRequest("**/v1/chats/availability");
    await page.getByLabel("Have a link?").press("Enter");
    expect((await req).postDataJSON()).toEqual({ code });
    await expect(page.getByRole("button", { name: "Join this chat" })).toBeVisible();
    expect(urls.some((u) => u.includes(code))).toBe(false);
  });

  test("a bare code is refused before any request: it has no key", async ({ page }) => {
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    await page.getByLabel("Have a link?").fill("aabbccddeeff");
    await page.getByRole("button", { name: "Join", exact: true }).click();
    await expect(page.locator("#join-error")).toHaveText("A code on its own can't join. Ask them to send the whole link.");
    await expect(page).toHaveURL(/\/start$/);
    expect(urls.filter((u) => u.includes("/v1/chats"))).toEqual([]);
  });

  test("a link without its key says so; the field takes URLs in the body face", async ({ page }) => {
    const field = page.getByLabel("Have a link?");
    // type=text, not url: the browser would block a bare code with its own tooltip first.
    await expect(field).toHaveAttribute("type", "text");
    await expect(field).toHaveAttribute("inputmode", "url");
    expect(await field.evaluate((el) => getComputedStyle(el).fontFamily)).not.toMatch(/mono/i);
    await field.fill("https://brnr.ashwinsathian.com/c#aabbccddeeff.24h");
    await page.getByRole("button", { name: "Join", exact: true }).click();
    await expect(page.locator("#join-error")).toHaveText("That link is missing its key. Paste the whole link you were sent.");
  });

  test("a link with no chat says no chat has it", async ({ page }) => {
    await mockChatAvailability(page, "not_found");
    await page.getByLabel("Have a link?").fill(makeInvite().link);
    await page.getByRole("button", { name: "Join", exact: true }).click();
    await expect(page.getByText("This chat doesn't exist.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Join this chat" })).toHaveCount(0);
  });

  test("a full or ended chat says so", async ({ page }) => {
    await mockChatAvailability(page, "unavailable");
    await page.getByLabel("Have a link?").fill(makeInvite().link);
    await page.getByRole("button", { name: "Join", exact: true }).click();
    await expect(page.getByText("This chat already has two people, or it has ended.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Join this chat" })).toHaveCount(0);
  });

  test("What our server sees, in a disclosure", async ({ page }) => {
    await page.getByText("What our server sees").click();
    await expect(page.getByText("Your messages, encrypted.", { exact: false })).toBeVisible();
    await expect(page.getByText("Messages you report, sealed so only our reviewer can open them.")).toBeVisible();
    // Nicknames travel inside the encrypted messages now (cf-backend S5), so the server never sees one.
    await expect(page.getByText(/nickname/i)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "https://brnr.ashwinsathian.com/privacy");
  });
});

test.describe("No sign-in (WQ-4, cf-backend Auth)", () => {
  test("/ renders without calling the API", async ({ page }) => {
    const api: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/v1/")) api.push(r.url());
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await observe(page, 1000);
    expect(api).toEqual([]);
  });

  test("a busy API (429) gets its own words, and the page stays usable", async ({ page }) => {
    await page.route("**/v1/chats", (r) => r.fulfill({ status: 429, contentType: "application/json", body: '{"code":"RATE_LIMITED"}' }));
    await page.addInitScript((key) => localStorage.setItem(key, JSON.stringify({ themeMode: "dark" })), PREFS_KEY);
    await page.goto("/");
    await page.getByRole("button", { name: "Start a chat" }).click();
    await expect(page.getByText("Too many tries from this network. Wait a minute, then try again.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Start a chat" })).toBeEnabled();
  });

  test("the day's cap (503 BUSY) says when new chats open again, not 'a minute'", async ({ page }) => {
    await page.route("**/v1/chats", (r) => r.fulfill({ status: 503, contentType: "application/json", body: '{"code":"BUSY"}' }));
    await page.goto("/");
    await page.getByRole("button", { name: "Start a chat" }).click();
    await expect(page.getByText(/started all the new chats it can today\. Open chats still work\. New ones open again at/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Start a chat" })).toBeEnabled();
  });

  // Was "after retrying" (3 tries): the retries were the burner mint's. A create isn't retried,
  // since a lost answer may already have spent one of the day's chats.
  test("an unreachable API says check your connection", async ({ page }) => {
    let tries = 0;
    await page.route("**/v1/chats", (r) => {
      tries++;
      return r.abort("connectionrefused");
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Start a chat" }).click();
    await expect(page.getByText("Couldn't start a chat. Check your connection, then try again.")).toBeVisible({ timeout: 10_000 });
    expect(tries).toBe(1);
  });

  test("the first action creates the chat, with no sign-in before it", async ({ page }) => {
    await mockApi(page);
    const order: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/v1/") && r.method() === "POST") order.push(new URL(r.url()).pathname);
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Start a chat" }).click();
    await expect(page).toHaveURL(/\/chat$/);
    expect(order.slice(0, 1)).toEqual(["/v1/chats"]);
    expect(order.filter((p) => p.startsWith("/v1/auth/") || p.startsWith("/v1/devices/"))).toEqual([]);
  });
});
