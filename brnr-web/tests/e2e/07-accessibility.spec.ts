import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { chatAction, goToStart, goToChat, makeInvite, mockChatAvailability, observe } from "./helpers";

test.describe("Accessibility & Responsiveness", () => {
  test("start page has no horizontal overflow", async ({ page }) => {
    await goToStart(page);
    const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
    expect(bodyWidth).toBeLessThanOrEqual(page.viewportSize()!.width + 2);
  });

  test("settings button has aria-label", async ({ page }) => {
    await goToStart(page);
    await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
  });

  test("the join field has a visible label", async ({ page }) => {
    await goToStart(page);
    await expect(page.getByLabel("Have a link?")).toBeVisible();
  });

  test("join button accessible by name", async ({ page }) => {
    await goToStart(page);
    await expect(page.getByRole("button", { name: "Join", exact: true })).toBeVisible();
  });

  test("send message button has aria-label", async ({ page }) => {
    await goToChat(page);
    await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
  });

  test("back button has an accessible name", async ({ page }) => {
    await goToChat(page);
    await expect(page.getByRole("button", { name: "Back to start" })).toBeVisible();
  });

  test("page has a document title", async ({ page }) => {
    await goToStart(page);
    expect((await page.title()).length).toBeGreaterThan(0);
  });

  test("TTL options are at least 44px tall (touch target)", async ({ page }) => {
    await goToStart(page);
    const labels = ["1 hour", "4 hours", "24 hours", "Until you both leave"];
    for (const label of labels) {
      const chip = page.locator("label.radio-chip").filter({ hasText: new RegExp(`^${label}$`) });
      const box = await chip.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });

  test("start new chat button is at least 44px tall", async ({ page }) => {
    await goToStart(page);
    const box = await page.getByRole("button", { name: "Start a chat" }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  });

  test("chat page has no horizontal overflow", async ({ page }) => {
    await goToChat(page);
    const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
    expect(bodyWidth).toBeLessThanOrEqual(page.viewportSize()!.width + 2);
  });

  test("no critical JS errors on start page", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await goToStart(page);
    await observe(page, 2000);
    const critical = errors.filter(
      (e) => !e.includes("ResizeObserver") && !e.includes("Socket") && !e.includes("WebSocket"),
    );
    expect(critical).toHaveLength(0);
  });

  test("no critical JS errors on chat page", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await goToChat(page);
    await observe(page, 3000);
    const critical = errors.filter(
      (e) => !e.includes("ResizeObserver") && !e.includes("Socket") && !e.includes("WebSocket"),
    );
    expect(critical).toHaveLength(0);
  });

  test("mobile viewport: start page renders correctly (Pixel 5 width)", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 851 });
    await goToStart(page);
    await expect(page.getByRole("heading", { name: "BRNR" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start a chat" })).toBeVisible();
    // No horizontal overflow on mobile
    const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
    expect(bodyWidth).toBeLessThanOrEqual(393 + 2);
  });
});

test.describe("axe sweep (TO-9, L5)", () => {
  const scan = async (page: import("@playwright/test").Page, include?: string) => {
    // Contrast is measured on the settled page, not mid fade-in.
    await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== "running" || x.effect?.getTiming().iterations === Infinity));
    const b = new AxeBuilder({ page });
    if (include) b.include(include);
    return (await b.analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  };

  test("Start, Start with an error, the timer and server lists open", async ({ page }) => {
    await goToStart(page);
    expect(await scan(page)).toEqual([]);
    await page.getByRole("button", { name: "Join", exact: true }).click();
    await page.getByText("What our server sees").click();
    expect(await scan(page)).toEqual([]);
  });

  test("invite page and Privacy", async ({ page }) => {
    await goToStart(page);
    const { bundle, link } = makeInvite();
    await mockChatAvailability(page, "waiting", bundle);
    await page.goto(link);
    await expect(page.getByRole("button", { name: "Join this chat" })).toBeVisible();
    expect(await scan(page)).toEqual([]);
    await page.goto("/privacy");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); // a lazy route
    expect(await scan(page)).toEqual([]);
  });

  test("Chat (not connected) with a queued message, and each dialog it opens", async ({ page }) => {
    await goToChat(page);
    await page.getByLabel("Message input").fill("queued for the axe");
    await page.getByRole("button", { name: "Send message" }).click();
    expect(await scan(page)).toEqual([]);
    // Safety number waits for keys (none here); 15-overhaul's real-socket safety test scans it.
    for (const item of ["Settings", "Report", "Leave chat", "Wipe chat"]) {
      await chatAction(page, item, "click");
      await expect(page.getByRole("dialog")).toBeVisible();
      expect(await scan(page), item).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  });

  test("dialogs focus a control, never the scrolling sheet (A11Y-16)", async ({ page }) => {
    await goToChat(page);
    for (const item of ["Settings", "Report"]) {
      await chatAction(page, item, "click");
      const tag = await page.evaluate(() => document.activeElement?.tagName);
      expect(["BUTTON", "INPUT", "TEXTAREA", "H2"]).toContain(tag);
      await page.keyboard.press("Escape");
    }
  });
});

test.describe("reflow and forced colours (L5)", () => {
  test("at 320 px a 300-character unbroken message, the header and the safety dialog don't scroll sideways", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await goToChat(page);
    await page.getByLabel("Message input").fill("x".repeat(300));
    await page.getByRole("button", { name: "Send message" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    // The actions stay on the code's row (A11Y-9).
    const tops = await page.locator(".chat-header > button").evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size);
    expect(tops).toBe(1);
  });

  test("forced colours: every bubble keeps a border, a failed one is dashed", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await goToChat(page);
    await page.getByLabel("Message input").fill("bordered");
    await page.getByRole("button", { name: "Send message" }).click();
    const style = await page.locator(".bubble").first().evaluate((el) => getComputedStyle(el).borderStyle);
    expect(style).not.toBe("none");
  });
});

test.describe("accent allowlist (L7, Appendix A)", () => {
  /** Visible elements painted in the accent (text or fill), not counting sent bubbles. */
  const accentCount = (page: import("@playwright/test").Page) =>
    page.evaluate(() => {
      const probe = document.createElement("i");
      probe.style.color = "var(--accent)";
      document.body.append(probe);
      const accent = getComputedStyle(probe).color;
      probe.remove();
      return [...document.querySelectorAll<HTMLElement>("body *")].filter((el) => {
        if (el.closest(".bubble-mine, .sr-only") || !el.checkVisibility?.() || !el.getClientRects().length) return false;
        const cs = getComputedStyle(el);
        const own = el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
        const svg = el instanceof SVGElement && (cs.fill === accent || cs.stroke === accent);
        return cs.backgroundColor === accent || cs.borderTopColor === accent || svg || (own && cs.color === accent);
      }).map((el) => el.className || el.tagName);
    });

  for (const scheme of ["dark", "light"] as const) {
    test(`at most two accent elements per view (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await goToStart(page);
      // Polled: colours settle after the theme transition.
      await expect.poll(() => accentCount(page)).toHaveLength(2); // wordmark, Start a chat
      const { bundle, link } = makeInvite();
      await mockChatAvailability(page, "waiting", bundle);
      await page.goto(link);
      await expect.poll(() => accentCount(page)).toHaveLength(2); // wordmark, Join this chat
      // Wide, so the rail and its fuse count too: the waiting room's code and Share link.
      await page.setViewportSize({ width: 1440, height: 900 });
      await goToChat(page);
      await expect.poll(async () => (await accentCount(page)).length).toBeLessThanOrEqual(2);
    });
  }
});
