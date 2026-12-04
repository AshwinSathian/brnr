// scripts/e2ee-1x-guard.sh --self-test: a planted 1.x name is caught, an allowed test input isn't.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { test } from "node:test";

test("the 1.x guard's self-test passes", () => {
  const r = spawnSync("bash", [resolve(import.meta.dirname, "e2ee-1x-guard.sh"), "--self-test"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});
