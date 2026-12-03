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

export function parseColor(v: string): RGBA {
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
  const ok = v.match(/^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)(%?))?\s*\)$/);
  if (ok) {
    const [, l = "0", lp, c = "0", h = "0", a, ap] = ok;
    const L = Number(l) / (lp ? 100 : 1);
    const alpha = a === undefined ? 1 : Number(a) / (ap ? 100 : 1);
    return [...oklchToSrgb(L, Number(c), Number(h)), alpha];
  }
  if (v === "transparent") return [0, 0, 0, 0];
  throw new Error(`unparsed colour ${v}`);
}

/** OKLCH → sRGB 0–255, clamped (Björn Ottosson's matrices, as CSS Color 4 specifies). */
export function oklchToSrgb(L: number, C: number, H: number): [number, number, number] {
  const hr = (H * Math.PI) / 180;
  const a = C * Math.cos(hr);
  const b = C * Math.sin(hr);
  const l_ = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  return lin.map((x) => Math.round(Math.min(1, Math.max(0, gamma(x))) * 255)) as [number, number, number];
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
  ...["--text-primary", "--text-muted", "--accent", "--danger"].flatMap((fg) =>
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

describe("oklch parsing", () => {
  it("converts known colours", () => {
    expect(oklchToSrgb(0.6279554, 0.2576833, 29.2338851)).toEqual([255, 0, 0]);
    expect(oklchToSrgb(1, 0, 0)).toEqual([255, 255, 255]);
    expect(oklchToSrgb(0, 0, 0)).toEqual([0, 0, 0]);
    expect(parseColor("oklch(52% 0.1 40 / 50%)")[3]).toBe(0.5);
  });
});

describe("index.css v3", () => {
  it("states every colour token in oklch (or a system colour)", () => {
    for (const [name, raw] of base) {
      if (!/^--(bg|panel|text-primary|text-muted|border|accent|on-|bubble|danger|overlay|selection|shadow-color)/.test(name)) continue;
      for (const scheme of ["light", "dark"] as Scheme[]) expect(pick(raw, scheme), name).toMatch(/^(oklch\(|var\(|transparent)/);
    }
  });

  it("the light ground is a neutral paper, not cream", () => {
    const [r, , b] = token("--bg", "light", false);
    expect(r - b, "red minus blue on the light ground").toBeLessThanOrEqual(6);
  });

  it("burn durations match MessageList.tsx, which unmounts on them", () => {
    const list = readFileSync(fileURLToPath(new URL("../components/chat/MessageList.tsx", import.meta.url)), "utf8");
    const burn = Number(/export const BURN_MS = (\d+)/.exec(list)?.[1]);
    const stagger = Number(/export const BURN_STAGGER_MS = (\d+)/.exec(list)?.[1]);
    expect(base.get("--dur-burn")).toBe(`${burn}ms`);
    expect(base.get("--dur-chat-burn")).toBe(`${burn + stagger}ms`);
  });

  it("has no global reduced-motion kill: each move keeps its designed fallback", () => {
    expect(css).not.toMatch(/animation-duration:\s*0\.01ms\s*!important/);
  });
});

describe("index.css hygiene", () => {
  it("drops the old tokens and helpers", () => {
    for (const gone of ["--fg:", "--olive", "--shadow-ember", "--surface", "--divider", ".glass", ".gradient-text"]) {
      expect(css, gone).not.toContain(gone);
    }
  });

  it("has no focus rings, except the system one in forced colours", () => {
    expect(css).toMatch(/:focus, :focus-visible \{ outline: none; \}/);
    expect(css).toMatch(/@media \(forced-colors: active\) \{\s*:focus-visible \{ outline: 2px solid Highlight/);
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
