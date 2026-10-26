import { describe, expect, it } from "vitest";
import { placeMenu } from "./placeMenu";

const vp = { width: 400, height: 800 };
const menu = { width: 200, height: 300 };
const anchorAt = (top: number, left: number, size = 44) => ({ top, bottom: top + size, left, right: left + size });

describe("placeMenu", () => {
  it("opens below, end-aligned to the trigger in LTR", () => {
    expect(placeMenu(anchorAt(10, 340), menu, vp)).toEqual({ top: 58, left: 184 });
  });

  it("start-aligns in RTL when asked for end", () => {
    expect(placeMenu(anchorAt(10, 16), menu, vp, { rtl: true })).toEqual({ top: 58, left: 16 });
  });

  it("start align in LTR uses the anchor's left edge", () => {
    expect(placeMenu(anchorAt(10, 16), menu, vp, { align: "start" })).toEqual({ top: 58, left: 16 });
  });

  it("flips above when there is no room below", () => {
    expect(placeMenu(anchorAt(700, 340), menu, vp).top).toBe(700 - 4 - 300);
  });

  it("clamps into the viewport when neither side fits", () => {
    const tall = { width: 200, height: 700 };
    const { top } = placeMenu(anchorAt(300, 340), tall, vp);
    expect(top).toBeGreaterThanOrEqual(8);
    expect(top + 700).toBeLessThanOrEqual(792);
  });

  it("never spills off the inline edges", () => {
    expect(placeMenu(anchorAt(10, 0, 20), menu, vp).left).toBe(8);
    expect(placeMenu(anchorAt(10, 390, 20), menu, vp, { align: "start" }).left).toBe(192);
  });
});
