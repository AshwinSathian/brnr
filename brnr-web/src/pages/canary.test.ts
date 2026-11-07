import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// ZTO-3: a warrant canary that isn't renewed reads as a legal event. The owner renews the month
// in PrivacyPage.tsx (MAINTENANCE.md, Monthly); this fails once it is two months old, so a
// missed month blocks check:all (and so a push) before it becomes two.
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function canaryAge(source: string, now: Date): number {
  const m = /As of <strong>(\w+) (\d{4})<\/strong>/.exec(source);
  if (!m) throw new Error("no canary date in PrivacyPage.tsx");
  const month = MONTHS.indexOf(m[1] ?? "");
  if (month < 0) throw new Error(`not a month: ${m[1]}`);
  return (now.getFullYear() - Number(m[2])) * 12 + now.getMonth() - month;
}

describe("warrant canary", () => {
  it("counts months since the stated one", () => {
    const src = "As of <strong>October 2026</strong>, BRNR";
    expect(canaryAge(src, new Date(2026, 9, 31))).toBe(0);
    expect(canaryAge(src, new Date(2026, 10, 7))).toBe(1);
    expect(canaryAge(src, new Date(2027, 0, 1))).toBe(3);
  });

  it("is renewed: at most a month old", () => {
    const src = readFileSync(new URL("./PrivacyPage.tsx", import.meta.url), "utf8");
    expect(canaryAge(src, new Date()), "renew the canary month in PrivacyPage.tsx (owner)").toBeLessThan(2);
  });
});
