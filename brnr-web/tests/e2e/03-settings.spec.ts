import { test, expect, type Page } from "@playwright/test";
import { goToStart, PREFS_KEY } from "./helpers";

/** The drawer's own toggle: the start page's server list also mentions read receipts. */
const receiptsRow = (page: Page) => page.getByRole("dialog", { name: "Settings" }).getByText("Read receipts", { exact: true });

test.describe("Settings Drawer", () => {
  test.beforeEach(async ({ page }) => {
    await goToStart(page);
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  });

  test("drawer shows Appearance section header", async ({ page }) => {
    await expect(
      page.locator("text=Appearance").or(page.locator("text=APPEARANCE")).first()
    ).toBeVisible({ timeout: 4000 });
  });

  test("drawer shows System, Light, Dark theme radios, System first", async ({ page }) => {
    const radios = page.getByRole("group", { name: "Theme" }).getByRole("radio");
    await expect(radios).toHaveCount(3);
    await expect(radios.nth(0)).toHaveAccessibleName("System");
    await expect(radios.nth(1)).toHaveAccessibleName("Light");
    await expect(radios.nth(2)).toHaveAccessibleName("Dark");
  });

  test("switching to Light changes html data-theme to 'light'", async ({ page }) => {
    await page.getByRole("radio", { name: "Light" }).check();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("System (the default) leaves html data-theme unset", async ({ page }) => {
    await page.getByRole("radio", { name: "Light" }).check();
    await page.getByRole("radio", { name: "System" }).check();
    expect(await page.locator("html").getAttribute("data-theme")).toBeNull();
  });

  test("switching to Dark resets html data-theme to 'dark'", async ({ page }) => {
    await page.getByRole("radio", { name: "Light" }).check();
    await page.getByRole("radio", { name: "Dark" }).check();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("System theme saves 'system' to localStorage", async ({ page }) => {
    await page.getByRole("radio", { name: "System" }).check();
    await expect.poll(() => page.evaluate((key) => (JSON.parse(localStorage.getItem(key) ?? "{}") as { themeMode?: string }).themeMode, PREFS_KEY)).toBe("system");
  });

  test("Light theme change persists to localStorage", async ({ page }) => {
    await page.getByRole("radio", { name: "Light" }).check();
    await expect.poll(() => page.evaluate((key) => (JSON.parse(localStorage.getItem(key) ?? "{}") as { themeMode?: string }).themeMode, PREFS_KEY)).toBe("light");
  });

  test("has no Sound row (#16)", async ({ page }) => {
    await expect(receiptsRow(page)).toBeVisible({ timeout: 4000 });
    await expect(page.getByText(/sound/i)).toHaveCount(0);
  });

  test("Read receipts row visible in drawer", async ({ page }) => {
    await expect(receiptsRow(page)).toBeVisible({ timeout: 4000 });
  });

  test("Privacy Policy link opens the site's page in a new tab, so the chat stays open", async ({ page }) => {
    const a = page.getByRole("dialog", { name: "Settings" }).getByRole("link", { name: "Privacy policy" });
    await expect(a).toBeVisible({ timeout: 4000 });
    await expect(a).toHaveAttribute("href", "https://brnr.ashwinsathian.com/privacy");
    await expect(a).toHaveAttribute("target", "_blank");
    await expect(a).toHaveAttribute("rel", "noopener noreferrer");
  });

  test("Source code link opens the repository in a new tab (AGPL-3.0 §13)", async ({ page }) => {
    const a = page.getByRole("dialog", { name: "Settings" }).getByRole("link", { name: "Source code" });
    await expect(a).toBeVisible({ timeout: 4000 });
    await expect(a).toHaveAttribute("href", /^https:\/\/github\.com\/AshwinSathian\/brnr(\/tree\/[0-9a-f]{7,40})?$/);
    await expect(a).toHaveAttribute("target", "_blank");
  });

  test("has no Reset onboarding or Report a concern rows", async ({ page }) => {
    await expect(receiptsRow(page)).toBeVisible({ timeout: 4000 });
    await expect(page.getByText(/reset onboarding|report a concern/i)).toHaveCount(0);
  });

  test("Closing drawer hides theme buttons", async ({ page }) => {
    // Find and click a close button
    let closed = false;
    for (const btn of await page.getByRole("button").all()) {
      const label = await btn.getAttribute("aria-label").catch(() => null);
      if (label && /close/i.test(label)) {
        await btn.click();
        closed = true;
        break;
      }
    }
    if (!closed) await page.keyboard.press("Escape");
    await expect(page.getByRole("radio", { name: "Light" })).not.toBeVisible({ timeout: 3000 });
  });
});
