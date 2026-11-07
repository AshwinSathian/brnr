import { describe, expect, it } from "vitest";
import { isComposing } from "./ime";

const ev = (init: KeyboardEventInit & { keyCode?: number }) => ({ nativeEvent: { isComposing: false, keyCode: 13, ...init } as KeyboardEvent });

describe("isComposing (ZUX-1)", () => {
  it("is true for an IME's Enter, by flag or by Safari's keyCode 229", () => {
    expect(isComposing(ev({ isComposing: true }))).toBe(true);
    expect(isComposing(ev({ keyCode: 229 }))).toBe(true);
  });
  it("is false for a plain Enter", () => {
    expect(isComposing(ev({}))).toBe(false);
  });
});
