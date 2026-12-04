import { test, expect, type Page } from "@playwright/test";
import { bodyRgb, goToChat, goToStart } from "./helpers";

// Phase 1 (PLAN-web-loupe-remediation.md): tokens, type, primitives.

async function focusedName(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return el?.getAttribute("aria-label") ?? el?.textContent?.trim() ?? null;
  });
}

test.describe("Tokens and first paint", () => {
  for (const [scheme, rgb] of [
    ["light", "rgb(252, 251, 250)"],
    ["dark", "rgb(14, 12, 10)"],
  ] as const) {
    test(`a fresh ${scheme} profile paints the ${scheme} page colour before the app loads`, async ({ browser }) => {
      const ctx = await browser.newContext({ colorScheme: scheme });
      const page = await ctx.newPage();
      // No app JS at all: only index.html's inline style can paint.
      await page.route(/\.(js|tsx?)(\?|$)/, (r) => r.abort());
      await page.goto("/", { waitUntil: "domcontentloaded" });
      expect(await bodyRgb(page)).toBe(rgb);
      expect(await page.locator("#root").innerHTML()).toBe("");
      await ctx.close();
    });
  }

  test("an explicit Light theme wins over a dark OS", async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: "dark" });
    const page = await ctx.newPage();
    await goToStart(page);
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("radio", { name: "Light" }).check();
    expect(await bodyRgb(page)).toBe("rgb(252, 251, 250)");
    const metas = await page.locator('meta[name="theme-color"]').evaluateAll((ms) =>
      ms.map((m) => (m as HTMLMetaElement).content),
    );
    expect(metas).toEqual(["rgb(252, 251, 250)", "rgb(252, 251, 250)"]);
    await page.getByRole("radio", { name: "System" }).check();
    expect(await bodyRgb(page)).toBe("rgb(14, 12, 10)");
    await ctx.close();
  });

  test("text scales with the root font size (rem type)", async ({ page }) => {
    await goToChat(page);
    await page.addStyleTag({ content: "html { font-size: 32px !important; }" });
    const sizes = await page.evaluate(() => {
      const px = (el: Element | null) => (el ? getComputedStyle(el).fontSize : null);
      const bubble = document.createElement("div");
      bubble.className = "bubble bubble-theirs";
      bubble.textContent = "hi";
      const meta = document.createElement("span");
      meta.className = "meta";
      meta.textContent = "12:00";
      document.body.append(bubble, meta);
      const out = {
        message: px(bubble),
        input: px(document.querySelector('[aria-label="Message input"]')),
        meta: px(meta),
      };
      bubble.remove();
      meta.remove();
      return out;
    });
    expect(sizes).toEqual({ message: "32px", input: "32px", meta: "24px" });
  });

  test("primary buttons meet 4.5:1 (Start a chat)", async ({ page }) => {
    await goToStart(page);
    const enter = page.getByRole("button", { name: "Start a chat" });
    const ratio = await enter.evaluate((el) => {
      const ctx = document.createElement("canvas").getContext("2d")!;
      const rgb = (s: string) => {
        ctx.fillStyle = s;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
      };
      const lum = (c: number[]) => {
        const [r = 0, g = 0, b = 0] = c.map((v) => {
          const x = v / 255;
          return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const cs = getComputedStyle(el);
      const [a = 0, b = 0] = [lum(rgb(cs.color)), lum(rgb(cs.backgroundColor))].sort((x, y) => y - x);
      return (a + 0.05) / (b + 0.05);
    });
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });
});

test.describe("Primitives", () => {
  // The chat menu lives in the header below the rail's 1100px; these test the Menu itself.
  test.use({ viewport: { width: 1024, height: 768 } });
  test("Menu: arrows, Home/End, Escape returns focus to the trigger", async ({ page }) => {
    await goToChat(page);
    const trigger = page.getByRole("button", { name: "More options" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu", { name: "More options" });
    await expect(menu).toBeVisible();
    const items = menu.getByRole("menuitem");
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(items.last()).toBeFocused();
    await expect(items.last()).toHaveText("Wipe chat");
    await page.keyboard.press("ArrowDown");
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  test("Menu: destructive items come last, after a separator", async ({ page }) => {
    await goToChat(page);
    await page.getByRole("button", { name: "More options" }).click();
    const menu = page.getByRole("menu", { name: "More options" });
    await expect(menu).toBeVisible();
    const roles = await menu.locator(":scope > *").evaluateAll((els) =>
      els.map((e) => e.getAttribute("role") + ":" + (e.textContent ?? "").trim()),
    );
    const sep = roles.findIndex((r) => r.startsWith("separator"));
    expect(roles.slice(sep + 1)).toEqual(["menuitem:Leave chat", "menuitem:Wipe chat"]);
  });

  test("Menu: a tap outside closes it without activating what is underneath", async ({ page }) => {
    await goToChat(page);
    await page.getByRole("button", { name: "More options" }).click();
    const menu = page.getByRole("menu", { name: "More options" });
    await expect(menu).toBeVisible();
    const back = page.getByRole("button", { name: "Back to start" });
    await back.click();
    await expect(menu).toBeHidden();
    await expect(page).toHaveURL(/\/chat$/);
    // The next click works normally.
    await back.click();
    await expect(page).toHaveURL(/\/$/);
  });

  test("Menu: arrowing through items tints the focused item, with no ring", async ({ page }) => {
    await goToChat(page);
    await page.getByRole("button", { name: "More options" }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown");
    const style = (prop: "outlineStyle" | "backgroundColor") => page.evaluate((p) => getComputedStyle(document.activeElement!)[p], prop);
    expect(await style("outlineStyle")).toBe("none");
    // Polled: the tint fades in.
    await expect.poll(() => style("backgroundColor")).not.toBe("rgba(0, 0, 0, 0)");
  });

  test("Menu: clicking the trigger again closes it", async ({ page }) => {
    await goToChat(page);
    const trigger = page.getByRole("button", { name: "More options" });
    await trigger.click();
    await expect(page.getByRole("menu", { name: "More options" })).toBeVisible();
    await trigger.click();
    await expect(page.getByRole("menu", { name: "More options" })).toBeHidden();
  });

  test("Dialog opened from a menu item returns focus to the menu trigger", async ({ page }) => {
    await goToChat(page);
    const trigger = page.getByRole("button", { name: "More options" });
    await trigger.click();
    await page.getByRole("menuitem", { name: "Settings" }).click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("Destructive dialog focuses Cancel, and the page behind is inert", async ({ page, browserName }) => {
    await goToChat(page);
    await page.getByRole("button", { name: "More options" }).click();
    await page.getByRole("menuitem", { name: "Wipe chat" }).click();
    await expect(page.getByRole("dialog", { name: "Clear this screen?" })).toBeVisible();
    expect(await focusedName(page)).toBe("Cancel");
    // showModal() makes everything outside the dialog inert.
    // WebKit lets Tab leave a modal for the browser chrome; Chromium cycles inside it.
    if (browserName !== "chromium") return;
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("dialog"))).toBe(true);
  });

  test("Backdrop click closes a dialog", async ({ page }) => {
    await goToChat(page);
    await page.getByRole("button", { name: "More options" }).click();
    // Safety number waits for keys, which a mocked chat never has: Report is a plain dialog.
    await page.getByRole("menuitem", { name: "Report" }).click();
    const dialog = page.getByRole("dialog", { name: /^Report/ });
    await expect(dialog).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(dialog).toBeHidden();
  });

  test("Toggle: exactly one switch per toggle, label and keyboard work", async ({ page }) => {
    await goToStart(page);
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("switch")).toHaveCount(2); // Read receipts, Discreet mode
    const sw = page.getByRole("switch", { name: "Read receipts" });
    await expect(sw).toHaveCount(1);
    await expect(sw).toBeChecked();
    await sw.focus();
    await page.keyboard.press("Space");
    await expect(sw).not.toBeChecked();
    // The hit area covers the track.
    const box = await sw.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
  });

  test("RadioGroup: native radios stay visible under forced colours", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await goToStart(page);
    const radios = page.getByRole("group", { name: "Messages burn after" }).getByRole("radio");
    await expect(radios).toHaveCount(4);
    for (const r of await radios.all()) {
      await expect(r).toBeVisible();
      const box = await r.boundingBox();
      expect(box!.width).toBeGreaterThan(10);
    }
    await page.getByRole("radio", { name: "1 hour" }).check();
    await expect(page.getByText("Messages burn 1 hour after they're sent, or when the chat ends if that's sooner.")).toBeVisible();
  });

  test("forced colours: focus ring uses a system colour", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await goToStart(page);
    await page.keyboard.press("Tab");
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
    expect(outline).toBe("solid");
  });
});
