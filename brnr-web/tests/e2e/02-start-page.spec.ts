import { test, expect } from "@playwright/test";
import { goToStart, mockAuth, mockChatAvailability, PREFS_KEY, observe } from "./helpers";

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

  test("leads with one action; the timer sits behind Change (O5, UX-1)", async ({ page }) => {
    const start = page.getByRole("button", { name: "Start a chat" });
    await expect(start).toBeVisible();
    await expect(page.getByText("Messages burn when the chat ends, 24 hours after it starts.")).toBeVisible();
    await expect(page.getByRole("radio")).toHaveCount(0);
    const change = page.getByRole("button", { name: "Change" });
    await expect(change).toHaveAttribute("aria-expanded", "false");
    await change.click();
    await expect(page.getByRole("button", { name: "Done" })).toHaveAttribute("aria-expanded", "true");
    for (const label of ["1 hour", "4 hours", "24 hours", "Until you both leave"]) {
      await expect(page.getByRole("radio", { name: label, exact: true })).toBeVisible();
    }
  });

  for (const [label, line] of [
    ["1 hour", "Messages burn 1 hour after they're sent, or when the chat ends if that's sooner."],
    ["4 hours", "Messages burn 4 hours after they're sent, or when the chat ends if that's sooner."],
    ["Until you both leave", "Gone 10 minutes after you've both left, or 24 hours after it starts."],
  ] as const) {
    test(`the ${label} timer says what it does`, async ({ page }) => {
      await page.getByRole("button", { name: "Change" }).click();
      await page.getByRole("radio", { name: label, exact: true }).check();
      await expect(page.getByText(line)).toBeVisible();
    });
  }

  test("Start a chat creates the chat on the server and opens /chat, code not in the URL", async ({ page }) => {
    const created = page.waitForRequest((r) => r.url().endsWith("/v1/chats") && r.method() === "POST");
    await page.getByRole("button", { name: "Change" }).click();
    await page.getByRole("radio", { name: "1 hour" }).check();
    await page.getByRole("button", { name: "Start a chat" }).click();
    const body = (await created).postDataJSON() as Record<string, string>;
    expect(body.chatTtl).toBe("1h");
    expect(body.deviceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.signPk).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.seatSecretHash).toMatch(/^[a-f0-9]{64}$/);
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.locator('[aria-label="Message input"]')).toBeVisible();
  });

  test("the chat shows the code lowercase in three groups", async ({ page }) => {
    await page.getByRole("button", { name: "Start a chat" }).click();
    await expect(page.locator(".chat-header-code")).toHaveText(/^[0-9a-z]{4} [0-9a-z]{4} [0-9a-z]{4}$/);
  });

  test("one join field, labelled, for a code or a link", async ({ page }) => {
    await expect(page.getByLabel("Have a code or link?")).toBeVisible();
    await expect(page.getByRole("button", { name: "Join", exact: true })).toBeVisible();
  });

  test("Join with nothing says what a code is, in a status region", async ({ page }) => {
    await page.getByRole("button", { name: "Join", exact: true }).click();
    const status = page.locator("#join-error");
    await expect(status).toHaveAttribute("role", "status");
    await expect(status).toHaveText("That isn't a BRNR code or link. Codes are 12 letters and numbers.");
    await expect(page.getByLabel("Have a code or link?")).toHaveAttribute("aria-invalid", "true");
  });

  test("the field shows what was typed in lowercase (UX-12)", async ({ page }) => {
    const field = page.getByLabel("Have a code or link?");
    await field.fill("ABC1 23DE F456");
    await expect(field).toHaveValue("abc1 23de f456");
    expect(await field.evaluate((el) => getComputedStyle(el).textTransform)).toBe("none");
  });

  test("checks availability only on submit, with the code in the body; a pasted link works", async ({ page }) => {
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    await page.getByLabel("Have a code or link?").fill("https://brnr.ashwinsathian.com/c#aabbccddeeff.4h");
    await observe(page, 500);
    expect(urls.filter((u) => u.includes("availability"))).toEqual([]);
    const req = page.waitForRequest("**/v1/chats/availability");
    await page.getByLabel("Have a code or link?").press("Enter");
    expect((await req).postDataJSON()).toEqual({ code: "aabbccddeeff" });
    await expect(page).toHaveURL(/\/chat$/);
    expect(urls.some((u) => u.includes("aabbccddeeff"))).toBe(false);
  });

  test("a typo code says no chat has it", async ({ page }) => {
    await mockChatAvailability(page, "not_found");
    await page.getByLabel("Have a code or link?").fill("aabbccddeeff");
    await page.getByRole("button", { name: "Join", exact: true }).click();
    await expect(page.getByText("No chat with that code. Check it with whoever sent it.")).toBeVisible();
    await expect(page).not.toHaveURL(/\/chat$/);
  });

  test("a full or ended chat says so", async ({ page }) => {
    await mockChatAvailability(page, "unavailable");
    await page.getByLabel("Have a code or link?").fill("aabbccddeeff");
    await page.getByRole("button", { name: "Join", exact: true }).click();
    await expect(page.getByText("That chat already has two people, or it has ended.")).toBeVisible();
  });

  test("What our server sees, in a disclosure", async ({ page }) => {
    await page.getByText("What our server sees").click();
    await expect(page.getByText("Your messages, encrypted.", { exact: false })).toBeVisible();
    await expect(page.getByText("Your nickname, if you set one.")).toBeVisible();
  });
});

test.describe("Boot without sign-in (WQ-4)", () => {
  for (const path of ["/", "/privacy"]) {
    test(`${path} renders without calling the API`, async ({ page }) => {
      const api: string[] = [];
      page.on("request", (r) => {
        if (r.url().includes("/v1/")) api.push(r.url());
      });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await observe(page, 1000);
      expect(api).toEqual([]);
    });
  }

  test("a busy API (429) gets its own words, and the page stays usable", async ({ page }) => {
    await page.route("**/v1/auth/burner", (r) => r.fulfill({ status: 429, body: "{}" }));
    await page.addInitScript((key) => localStorage.setItem(key, JSON.stringify({ themeMode: "dark" })), PREFS_KEY);
    await page.goto("/");
    await page.getByRole("button", { name: "Start a chat" }).click();
    await expect(page.getByText("BRNR is busy right now. Try again in a minute.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Start a chat" })).toBeEnabled();
  });

  test("an unreachable API says check your connection, after retrying", async ({ page }) => {
    let tries = 0;
    await page.route("**/v1/auth/burner", (r) => {
      tries++;
      return r.abort("connectionrefused");
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Start a chat" }).click();
    await expect(page.getByText("Couldn't start a chat. Check your connection, then try again.")).toBeVisible({ timeout: 10_000 });
    expect(tries).toBe(3);
  });

  test("signs in on the first action, then creates the chat", async ({ page }) => {
    await mockAuth(page);
    const order: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/v1/") && r.method() === "POST") order.push(new URL(r.url()).pathname);
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Start a chat" }).click();
    await expect(page).toHaveURL(/\/chat$/);
    expect(order.slice(0, 2)).toEqual(["/v1/auth/burner", "/v1/chats"]);
  });
});
