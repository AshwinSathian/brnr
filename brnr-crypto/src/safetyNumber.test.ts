import { describe, expect, it } from "vitest";
import { computeSafetyNumber, formatSafetyNumber } from "./safetyNumber";

describe("computeSafetyNumber", () => {
  const keyA = "A".repeat(44);
  const keyB = "B".repeat(44);

  it("is order-independent: (A, B) and (B, A) produce identical output", () => {
    expect(computeSafetyNumber(keyA, keyB)).toEqual(computeSafetyNumber(keyB, keyA));
  });

  it("produces 12 groups of exactly 5 decimal digits each", () => {
    const groups = computeSafetyNumber(keyA, keyB);
    expect(groups).toHaveLength(12);
    for (const group of groups) {
      expect(group).toMatch(/^\d{5}$/);
    }
  });

  it("differs for different key pairs", () => {
    const keyC = "C".repeat(44);
    expect(computeSafetyNumber(keyA, keyB)).not.toEqual(computeSafetyNumber(keyA, keyC));
  });

  it("is deterministic across repeated calls", () => {
    expect(computeSafetyNumber(keyA, keyB)).toEqual(computeSafetyNumber(keyA, keyB));
  });
});

describe("formatSafetyNumber", () => {
  it("renders 3 rows of 4 space-joined groups", () => {
    const groups = computeSafetyNumber("A".repeat(44), "B".repeat(44));
    const formatted = formatSafetyNumber(groups);
    const rows = formatted.split("\n");
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.split(" ")).toHaveLength(4);
    }
  });
});
