import { test, expect } from "@playwright/test";
import { goToStart, PREFS_KEY } from "./helpers";

test.describe("Settings Drawer", () => {
  test.beforeEach(async ({ page }) => {
    await goToStart(page);
    await page.getByRole("button", { name: "Settings" }).click();
    await page.waitForTimeout(350);
  });

  test("drawer shows Appearance section header", async ({ page }) => {
    await expect(
      page.locator("text=Appearance").or(page.locator("text=APPEARANCE")).first()
    ).toBeVisible({ timeout: 4000 });
  });

  test("drawer shows System, Light, Dark theme radios, System first", async ({ page }) => {
    const radios = page.getByRole("radiogroup", { name: "Theme" }).getByRole("radio");
    await expect(radios).toHaveCount(3);
    await expect(radios.nth(0)).toHaveAccessibleName("System");
    await expect(radios.nth(1)).toHaveAccessibleName("Light");
    await expect(radios.nth(2)).toHaveAccessibleName("Dark");
  });

  test("switching to Light changes html data-theme to 'light'", async ({ page }) => {
    await page.getByRole("radio", { name: "Light" }).check();
    await page.waitForTimeout(200);
    expect(await page.locator("html").getAttribute("data-theme")).toBe("light");
  });

  test("System (the default) leaves html data-theme unset", async ({ page }) => {
    await page.getByRole("radio", { name: "Light" }).check();
    await page.getByRole("radio", { name: "System" }).check();
    expect(await page.locator("html").getAttribute("data-theme")).toBeNull();
  });

  test("switching to Dark resets html data-theme to 'dark'", async ({ page }) => {
    await page.getByRole("radio", { name: "Light" }).check();
    await page.getByRole("radio", { name: "Dark" }).check();
    await page.waitForTimeout(200);
    expect(await page.locator("html").getAttribute("data-theme")).toBe("dark");
  });

  test("System theme saves 'system' to localStorage", async ({ page }) => {
    await page.getByRole("radio", { name: "System" }).check();
    await page.waitForTimeout(200);
    const prefs = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), PREFS_KEY);
    expect(prefs.themeMode).toBe("system");
  });

  test("Light theme change persists to localStorage", async ({ page }) => {
    await page.getByRole("radio", { name: "Light" }).check();
    await page.waitForTimeout(200);
    const prefs = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), PREFS_KEY);
    expect(prefs.themeMode).toBe("light");
  });

  test("has no Sound row (#16)", async ({ page }) => {
    await expect(page.locator("text=Read receipts").first()).toBeVisible({ timeout: 4000 });
    await expect(page.getByText(/sound/i)).toHaveCount(0);
  });

  test("Read receipts row visible in drawer", async ({ page }) => {
    await expect(
      page.locator("text=Read receipts").or(page.locator("text=Read Receipts")).first()
    ).toBeVisible({ timeout: 4000 });
  });

  test("Privacy Policy link visible", async ({ page }) => {
    await expect(
      page.locator("a[href*='privacy']").or(page.locator("text=Privacy")).first()
    ).toBeVisible({ timeout: 4000 });
  });

  test("has no Reset onboarding or Report a concern rows", async ({ page }) => {
    await expect(page.locator("text=Read receipts").first()).toBeVisible({ timeout: 4000 });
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
    await page.waitForTimeout(400);
    await expect(page.getByRole("radio", { name: "Light" })).not.toBeVisible({ timeout: 3000 });
  });
});
