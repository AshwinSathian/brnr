import { describe, expect, it } from "vitest";
import { sourceUrl } from "./source";

describe("sourceUrl", () => {
  it("links a release to the commit it was built from", () => {
    expect(sourceUrl("20261206T092531-82cfc11")).toBe("https://github.com/AshwinSathian/brnr/tree/82cfc11");
  });
  it("links dev and dirty builds to the repository, since no commit matches them", () => {
    for (const id of ["dev", undefined, "20261206T092531-82cfc11-dirty"]) expect(sourceUrl(id)).toBe("https://github.com/AshwinSathian/brnr");
  });
});
