import { expect, type Locator, type Page, type Route } from "@playwright/test";
import { createE2ee, type Bundle } from "brnr-e2ee";

export const PREFS_KEY = "brnr.web.prefs";

/**
 * An observation window, not a wait for the UI: the test checks that something does NOT happen
 * (no request, no burn, no error) over this long. Everything else uses web-first assertions.
 */
export const observe = (page: Page, ms: number) => page.waitForTimeout(ms);

// Fake tokens for mocking auth (valid JWT-shaped strings)
const FAKE_ACCESS = "fake.access.token";
const FAKE_REFRESH = "fake.refresh.token";
const FAKE_USER_ID = "00000000-0000-0000-0000-000000000001";

/** A random 12-char Crockford chat code (D4). */
export function randomChatId(): string {
  const a = "0123456789abcdefghjkmnpqrstvwxyz";
  return Array.from({ length: 12 }, () => a[Math.floor(Math.random() * 32)]).join("");
}

/** A 12-char Crockford code anywhere in a string (request-URL audit, D5). */
export const CODE_IN_URL = /[0-9a-hjkmnp-tv-z]{12}/;

/**
 * Set up API mocks so auth never hits the real backend.
 * Call this ONCE before navigating, in a test or beforeEach.
 */
export async function mockAuth(page: Page): Promise<void> {
  // Mock burner token endpoint
  await page.route("**/v1/auth/burner", async (route: Route) => {
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        userId: FAKE_USER_ID,
        accessToken: FAKE_ACCESS,
        refreshToken: FAKE_REFRESH,
        accessExpiresInSec: 900,
        refreshExpiresInSec: 2592000,
      }),
    });
  });

  // Mock device registration
  await page.route("**/v1/devices/register", async (route: Route) => {
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ deviceId: "test-device-id", registered: true }),
    });
  });

  // Mock chat creation: any code works, the seat is stored locally by the app.
  await page.route("**/v1/chats", async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ code: randomChatId(), chatEndsAt: Date.now() + 86_400_000 }),
    });
  });

  // Mock token refresh
  await page.route("**/v1/auth/refresh", async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        accessToken: FAKE_ACCESS,
        refreshToken: FAKE_REFRESH,
      }),
    });
  });
}

/**
 * A creator's real bundle and invite for `code` (brnr-e2ee), and the link a joiner opens:
 * `/c#<code>.<ttl>.<commitment>.<psk>`. The bundle is what availability returns while waiting.
 */
export function makeInvite(code = randomChatId(), ttl = "1h"): { code: string; bundle: Bundle; link: string } {
  const e2ee = createE2ee();
  const prekey = e2ee.generatePrekey({ conversationId: code, prekeyId: 1 });
  const bundle = e2ee.buildBundle({ device: e2ee.generateIdentity(crypto.randomUUID()), prekey });
  const { commitment, psk } = e2ee.createInvite({ conversationId: code, bundle, prekey });
  return { code, bundle, link: `/c#${code}.${ttl}.${commitment}.${psk}` };
}

/** Mock the availability check (POST, code in the body). A waiting chat returns `bundle`, if given. */
export async function mockChatAvailability(
  page: Page,
  status: "not_found" | "waiting" | "unavailable" = "waiting",
  bundle?: Bundle,
): Promise<void> {
  await page.route("**/v1/chats/availability", async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(bundle ? { status, bundle } : { status }),
    });
  });
}

/**
 * Navigate to start page with auth mocked and onboarding bypassed.
 * This is the standard test setup for most tests.
 */
export async function goToStart(page: Page): Promise<void> {
  await mockAuth(page);
  await mockChatAvailability(page, "waiting");

  // Set prefs with onboardingCompleted before navigating
  await page.addInitScript((key) => {
    // Only set defaults if no prefs exist yet — preserves test-set values across navigations
    if (!localStorage.getItem(key)) {
      const prefs = {
        themeMode: "dark",
       
        showReadReceipts: true,
      };
      localStorage.setItem(key, JSON.stringify(prefs));
    }
  }, PREFS_KEY);

  await page.goto("/start");
  await page.waitForSelector("text=Start a chat", { timeout: 15_000 });
}

/**
 * Start a chat with the API mocked and land on /chat. The socket opens to a stand-in that never
 * answers, so the page shows the chat UI without a live connection. Reaching the real server,
 * the fake chat got refused or rate-limited depending on what ran before, and the page changed
 * under the test (the column went inert as the refusal burned).
 */
export async function goToChat(page: Page): Promise<string> {
  await page.routeWebSocket(/\/socket\.io\//, () => undefined);
  await goToStart(page);
  const created = page.waitForResponse((r) => r.url().endsWith("/v1/chats") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Start a chat" }).click();
  const { code } = (await (await created).json()) as { code: string };
  await page.waitForURL("**/chat");
  await page.waitForSelector('[aria-label="Message input"]', { timeout: 12_000 });
  return code;
}

/**
 * A creator's whole invite link on a real socket, read the way a person gets it: Copy link on
 * the waiting card (shown once the server holds the bundle), then the clipboard. Chromium only
 * (the clipboard permissions). The toast is dismissed by keyboard so it can't stack with a
 * later one or leave the toasts hovered. Returns the path: `/c#<code>.<ttl>.<commitment>.<psk>`.
 */
export async function copyInviteLink(p: Page): Promise<string> {
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await p.getByRole("region", { name: "Send this link to one person" }).getByRole("button", { name: "Copy link" }).press("Enter");
  const toast = p.locator(".toast", { hasText: "Link copied" });
  await expect(toast).toBeVisible({ timeout: 15_000 });
  const url = new URL(await p.evaluate(() => navigator.clipboard.readText()));
  await toast.getByRole("button", { name: "Dismiss" }).press("Enter");
  await expect(toast).toHaveCount(0);
  return url.pathname + url.hash;
}

/** Reset only localStorage prefs (onboarding becomes false again). */
export async function resetPrefs(page: Page): Promise<void> {
  await page.evaluate((key) => localStorage.removeItem(key), PREFS_KEY);
}

/** Set a specific preference value in localStorage. */
export async function setPref<T>(page: Page, key: string, value: T): Promise<void> {
  await page.evaluate(
    ([storageKey, prefKey, prefValue]) => {
      let prefs: Record<string, unknown> = {};
      try {
        const raw = localStorage.getItem(storageKey as string);
        if (raw) prefs = JSON.parse(raw) as Record<string, unknown>;
      } catch { /* ignore */ }
      prefs[prefKey as string] = prefValue;
      localStorage.setItem(storageKey as string, JSON.stringify(prefs));
    },
    [PREFS_KEY, key, value],
  );
}

/** A computed colour (tokens compute to oklch) as "rgb(r, g, b)", through a canvas. */
export function bodyRgb(page: Page): Promise<string> {
  return page.evaluate(() => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  });
}

/** Waits for every finite animation and transition to end (a cancelled one counts as ended). */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

/**
 * Runs a chat action (Settings, Report, Leave chat, Wipe chat…) from wherever this width keeps
 * it: the rail from 1100px, the ⋮ menu below. Returns the control that was used.
 */
export async function chatAction(page: Page, name: string, how: "click" | "dblclick" = "click"): Promise<Locator> {
  await page.locator(".chat-header").waitFor();
  const rail = page.getByRole("complementary", { name: "Chat details" });
  const control = (await rail.isVisible())
    ? rail.getByRole("button", { name, exact: true })
    : (await page.getByRole("button", { name: "More options" }).click(), page.getByRole("menuitem", { name, exact: true }));
  await control[how]();
  return control;
}
