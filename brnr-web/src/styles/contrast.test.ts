// Checks every Appendix A colour pair (PLAN-web-loupe-remediation.md) against the
// tokens actually written in index.css: 4.5:1 for text, 3:1 for non-text.
// Tints are composited over the surface they sit on before measuring.
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(fileURLToPath(new URL("../index.css", import.meta.url)), "utf8");

/** Body of the first `{…}` block that starts at or after `from`. */
function blockAfter(src: string, from: number): string {
  const open = src.indexOf("{", from);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(open + 1, i);
  }
  throw new Error("unbalanced braces");
}

function declarations(block: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, name, value] of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) if (name && value) out.set(name, value.trim());
  return out;
}

const base = declarations(blockAfter(css, css.indexOf(":root")));
const moreAt = css.indexOf("@media (prefers-contrast: more)");
const more = declarations(blockAfter(blockAfter(css, moreAt), 0));

type Scheme = "light" | "dark";
type RGBA = [number, number, number, number];

function parseColor(v: string): RGBA {
  const hex = v.match(/^#([0-9a-f]{6})$/i)?.[1];
  if (hex) {
    const n = parseInt(hex, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgba = v.match(/^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/);
  if (rgba) {
    const [, r = 0, g = 0, b = 0, a = 0] = rgba.map(Number);
    return [r, g, b, a];
  }
  if (v === "transparent") return [0, 0, 0, 0];
  throw new Error(`unparsed colour ${v}`);
}

/** Splits `light-dark(a, b)` at its top-level comma. */
function pick(value: string, scheme: Scheme): string {
  const inner = value.match(/^light-dark\((.*)\)$/)?.[1];
  if (inner === undefined) return value;
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      const [l, d] = [inner.slice(0, i).trim(), inner.slice(i + 1).trim()];
      return scheme === "light" ? l : d;
    }
  }
  throw new Error(`bad light-dark ${value}`);
}

function token(name: string, scheme: Scheme, moreContrast: boolean): RGBA {
  const raw = (moreContrast && more.get(name)) || base.get(name);
  if (!raw) throw new Error(`missing token ${name}`);
  let v = pick(raw, scheme);
  const ref = v.match(/^var\((--[\w-]+)\)$/)?.[1];
  if (ref) return token(ref, scheme, moreContrast);
  v = v.trim();
  return parseColor(v);
}

function over(top: RGBA, under: RGBA): RGBA {
  const [r, g, b, a] = top;
  const [ur, ug, ub] = under;
  return [r * a + ur * (1 - a), g * a + ug * (1 - a), b * a + ub * (1 - a), 1];
}

function luminance([r, g, b]: RGBA): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function ratio(a: RGBA, b: RGBA): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const SURFACES = ["--bg", "--panel", "--panel2"];
const TINTED = ["--bg", "--panel"]; // tints sit only on bg or panel

// [foreground, background (optionally "tint@surface"), minimum]
const PAIRS: [string, string, number][] = [
  ...["--text-primary", "--text-muted", "--accent", "--danger", "--success"].flatMap((fg) =>
    SURFACES.map((bg) => [fg, bg, 4.5] as [string, string, number]),
  ),
  ["--text-primary", "--panel-hover", 4.5],
  ["--text-muted", "--panel-hover", 4.5],
  ["--on-accent", "--accent", 4.5],
  ["--on-accent", "--accent-hover", 4.5],
  ...["--bubble-mine", "--bubble-mine-1", "--bubble-mine-2", "--bubble-mine-3"].map(
    (bg) => ["--on-bubble-mine", bg, 4.5] as [string, string, number],
  ),
  ...TINTED.flatMap((s) => [
    ["--danger", `--danger-tint@${s}`, 4.5],
    ["--text-primary", `--danger-tint@${s}`, 4.5],
    ["--text-muted", `--danger-tint@${s}`, 4.5],
    ["--accent", `--accent-tint@${s}`, 4.5],
    ["--text-primary", `--accent-tint@${s}`, 4.5],
    ["--text-muted", `--accent-tint@${s}`, 4.5],
  ] as [string, string, number][]),
  // Non-text: control borders and the focus ring against every surface.
  ...SURFACES.flatMap((bg) => [
    ["--border-control", bg, 3],
    ["--accent", bg, 3],
  ] as [string, string, number][]),
];

describe.each([
  ["dark", false],
  ["light", false],
  ["dark", true],
  ["light", true],
] as [Scheme, boolean][])("index.css tokens: %s, more contrast %s", (scheme, moreContrast) => {
  it.each(PAIRS)("%s on %s ≥ %d", (fg, bgSpec, min) => {
    const [first = "", surface] = bgSpec.split("@");
    let bg = token(first, scheme, moreContrast);
    if (surface) bg = over(bg, token(surface, scheme, moreContrast));
    expect(bg[3], `${bgSpec} must be opaque or composited`).toBe(1);
    const r = ratio(token(fg, scheme, moreContrast), bg);
    expect(r, `${fg} on ${bgSpec} = ${r.toFixed(2)}`).toBeGreaterThanOrEqual(min);
  });
});

describe("index.css hygiene", () => {
  it("drops the old tokens and helpers", () => {
    for (const gone of ["--fg:", "--olive", "--shadow-ember", "--surface", "--divider", ".glass", ".gradient-text"]) {
      expect(css, gone).not.toContain(gone);
    }
  });

  it("never removes the outline from inputs or reshapes focus", () => {
    // The one exception: headings focused by script after a route change (UX-9), never tab stops.
    const rest = css.replace('h1[tabindex="-1"]:focus, h2[tabindex="-1"]:focus, p[tabindex="-1"]:focus { outline: none; }', "");
    expect(rest).not.toMatch(/outline:\s*none/);
    // A revealed view once is focused by script, but it is content: it keeps a ring (ZA11Y-3).
    expect(css).toMatch(/\.bubble\[tabindex="-1"\]:focus \{ outline: 2px solid/);
    const focus = blockAfter(css, css.indexOf(":focus-visible"));
    expect(focus).not.toMatch(/border-radius/);
  });

  it("does not hide horizontal overflow on html or body", () => {
    for (const sel of ["html", "body"]) {
      const at = css.search(new RegExp(`^${sel}\\s*\\{`, "m"));
      expect(at, sel).toBeGreaterThanOrEqual(0);
      expect(blockAfter(css, at), sel).not.toMatch(/overflow-x/);
    }
  });

  it("gates smooth scrolling on reduced motion", () => {
    const html = blockAfter(css, css.search(/^html\s*\{/m));
    expect(html).not.toMatch(/scroll-behavior/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\)\s*\{\s*html\s*\{\s*scroll-behavior:\s*smooth/);
  });
});
