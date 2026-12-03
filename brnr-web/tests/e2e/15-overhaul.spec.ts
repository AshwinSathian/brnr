import { test, expect, type Page } from "@playwright/test";
import { bodyRgb, goToChat, goToStart } from "./helpers";

// UX overhaul (docs/plans/web-ux-overhaul/PLAN.md). Tags pick a slice's checks: @foundation,
// @log, @bubble, @burn, @header, @rail, @start, @overlay. Mocked tests run anywhere; the
// "real sockets" groups need the local stack (E2E_LOCAL_STACK=1).

/** Appends a stand-in element with these classes and reads one computed style from it. */
async function styleOf(page: Page, html: string, selector: string, prop: string): Promise<string> {
  return page.evaluate(
    ([h, sel, p]) => {
      const host = document.createElement("div");
      host.innerHTML = h!;
      document.body.append(host);
      const v = getComputedStyle(host.querySelector(sel!)!).getPropertyValue(p!);
      host.remove();
      return v;
    },
    [html, selector, prop],
  );
}

test.describe("@foundation motion and press", () => {
  test("reduced motion keeps the designed fallbacks, not a global kill", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await goToStart(page);
    // Spinners still wait a second before showing.
    expect(await styleOf(page, '<span class="spinner"></span>', ".spinner", "animation-delay")).toContain("1s");
    // A burning bubble fades over a visible time instead of vanishing.
    const burn = await styleOf(
      page,
      '<ol><li class="msg msg-burning"><div class="bubble bubble-mine">x</div></li></ol>',
      ".bubble",
      "animation-duration",
    );
    expect(parseFloat(burn) * (burn.endsWith("ms") ? 1 : 1000)).toBeGreaterThanOrEqual(100);
  });

  test("a pressed button visibly presses", async ({ page }) => {
    await goToStart(page);
    const btn = page.getByRole("button", { name: "Start a chat" });
    // Hold the button down without releasing: :active applies.
    await page.route("**/v1/chats", () => undefined); // never answers, so no navigation
    const box = (await btn.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect.poll(() => btn.evaluate((el) => getComputedStyle(el).scale)).not.toBe("none");
    await page.mouse.up();
  });

  test("hover tints apply only where hover is real", async ({ page }) => {
    await goToChat(page);
    const unguarded = await page.evaluate(() => {
      const out: string[] = [];
      const walk = (rules: CSSRuleList, inHover: boolean) => {
        for (const r of rules) {
          if (r instanceof CSSMediaRule) walk(r.cssRules, inHover || /hover:\s*hover/.test(r.conditionText));
          else if (r instanceof CSSStyleRule && /:hover/.test(r.selectorText) && !inHover) out.push(r.selectorText);
        }
      };
      for (const s of document.styleSheets) walk(s.cssRules, false);
      return out;
    });
    expect(unguarded).toEqual([]);
  });

  test("the light theme is a neutral paper", async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: "light" });
    const page = await ctx.newPage();
    await page.goto("/");
    const [r = 0, , b = 0] = (await bodyRgb(page)).match(/\d+/g)!.map(Number);
    expect(r - b).toBeLessThanOrEqual(6);
    await ctx.close();
  });
});
