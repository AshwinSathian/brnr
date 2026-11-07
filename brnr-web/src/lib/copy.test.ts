import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });
const sources = files(root).map((p) => [p.slice(root.length + 1), readFileSync(p, "utf8")] as const);
const html = readFileSync(join(root, "..", "index.html"), "utf8");
const manifest = JSON.parse(readFileSync(join(root, "..", "public", "manifest.json"), "utf8")) as Record<string, unknown>;

describe("copy hygiene (L6, Appendix B)", () => {
  it("the timer's words live in ttlCopy only", () => {
    // The Privacy page states retention in hours on purpose; everything else asks ttlCopy.
    const hits = sources
      .filter(([p, s]) => !["lib/ttlCopy.ts", "pages/PrivacyPage.tsx"].includes(p) && /\b24[  -]hours?\b|This session/.test(s.replace(/(^|[^:])\/\/.*$|\/\*[\s\S]*?\*\//gm, "$1")))
      .map(([p]) => p);
    expect(hits).toEqual([]);
  });

  it("no retired or untrue strings", () => {
    const banned = /"Ever\.|Ever\.<|throws it away|Tap to copy|Oops|from both devices|device name|Two people\. One code|military-grade|unhackable/;
    expect(sources.filter(([, s]) => banned.test(s)).map(([p]) => p)).toEqual([]);
    expect(html).not.toMatch(banned);
  });

  it("the wordmark, codes and safety digits are never machine-translated (UX-22)", () => {
    for (const [p, s] of sources) {
      // Every opening tag with one of these classes, wherever translate sits in it.
      for (const m of s.matchAll(/<\w+(?:[^>]|=>)*?className="[^"]*\b(wordmark|chat-header-code|code-card-code|start-code|safety-grid|mono)\b[^"]*"(?:[^>]|=>)*(?<!=)>/g))
        expect(m[0], `${p}: ${m[0]}`).toContain('translate="no"');
    }
    expect(sources.find(([p]) => p.endsWith("SettingsDrawer.tsx"))![1]).toContain('className="toggle-label" translate="no">BRNR');
  });
});

describe("link previews and install metadata (WQ-7, WQ-13, L6)", () => {
  const meta = (attr: string, key: string) => html.match(new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`))?.[1];

  it("a shared invite unfurls with a title, image and card, and never a code", () => {
    expect(meta("property", "og:title")).toBe("BRNR: burner chats for two");
    expect(meta("property", "og:image")).toBe("https://brnr.ashwinsathian.com/og-image.png");
    expect(meta("property", "og:url")).toBe("https://brnr.ashwinsathian.com/");
    expect(meta("name", "twitter:card")).toBe("summary_large_image");
    // The fragment never reaches a previewer; nothing in the head may name a code either.
    expect(html).not.toMatch(/\/c#|\b[0-9a-hjkmnp-tv-z]{4}[\s-]?[0-9a-hjkmnp-tv-z]{4}[\s-]?[0-9a-hjkmnp-tv-z]{4}\b/i);
    expect(JSON.stringify(manifest)).not.toMatch(/\/c#/);
  });

  it("the manifest focuses an open window, takes its links, and has screenshots", () => {
    expect(manifest.launch_handler).toEqual({ client_mode: "focus-existing" });
    expect(manifest.handle_links).toBe("preferred");
    expect(manifest.description).toBe(meta("name", "description"));
    expect((manifest.screenshots as Array<{ form_factor?: string }>).map((s) => s.form_factor ?? "narrow")).toEqual(["narrow", "wide"]);
  });
});
