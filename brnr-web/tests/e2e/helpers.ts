import type { Page, Route } from "@playwright/test";

export const PREFS_KEY = "brnr.web.prefs";

// Fake tokens for mocking auth (valid JWT-shaped strings)
const FAKE_ACCESS = "fake.access.token";
const FAKE_REFRESH = "fake.refresh.token";
const FAKE_USER_ID = "00000000-0000-0000-0000-000000000001";

/** Generate a valid 12-char hex chat ID. */
export function randomChatId(): string {
  return Array.from({ length: 12 }, () =>
    "0123456789abcdef"[Math.floor(Math.random() * 16)],
  ).join("");
}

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
 * Mock chat availability check.
 * @param status "open" | "waiting" | "full"
 */
export async function mockChatAvailability(
  page: Page,
  status: "open" | "waiting" | "full" = "open",
): Promise<void> {
  await page.route("**/v1/chats/*/availability", async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status }),
    });
  });
}

/**
 * Navigate to start page with auth mocked and onboarding bypassed.
 * This is the standard test setup for most tests.
 */
export async function goToStart(page: Page): Promise<void> {
  await mockAuth(page);
  await mockChatAvailability(page, "open");

  // Set prefs with onboardingCompleted before navigating
  await page.addInitScript((key) => {
    // Only set defaults if no prefs exist yet — preserves test-set values across navigations
    if (!localStorage.getItem(key)) {
      const prefs = {
        themeMode: "dark",
        soundEnabled: true,
        showReadReceipts: true,
        randomChatAvailable: false,
        onboardingCompleted: true,
      };
      localStorage.setItem(key, JSON.stringify(prefs));
    }
  }, PREFS_KEY);

  await page.goto("/start");
  await page.waitForSelector("text=Start new chat", { timeout: 15_000 });
}

/**
 * Navigate to /chat/:chatId with auth mocked.
 */
export async function goToChat(page: Page, chatId?: string): Promise<string> {
  const id = chatId ?? randomChatId();
  await mockAuth(page);

  await page.addInitScript((key) => {
    if (!localStorage.getItem(key)) {
      const prefs = {
        themeMode: "dark",
        soundEnabled: true,
        showReadReceipts: true,
        randomChatAvailable: false,
        onboardingCompleted: true,
      };
      localStorage.setItem(key, JSON.stringify(prefs));
    }
  }, PREFS_KEY);

  await page.goto(`/chat/${id}`);
  await page.waitForSelector('[aria-label="Message input"], button[aria-label="Leave chat"]', {
    timeout: 12_000,
  });
  return id;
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
        if (raw) prefs = JSON.parse(raw);
      } catch { /* ignore */ }
      prefs[prefKey as string] = prefValue;
      localStorage.setItem(storageKey as string, JSON.stringify(prefs));
    },
    [PREFS_KEY, key, value],
  );
}
