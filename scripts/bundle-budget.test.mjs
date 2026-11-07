import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { measure, MAIN_MAX } from "./bundle-budget.mjs";

function dist(mainBytes) {
  const d = mkdtempSync(join(tmpdir(), "budget-"));
  mkdirSync(join(d, "assets"));
  writeFileSync(join(d, "assets", "index-Ab_1.js"), "x".repeat(mainBytes));
  writeFileSync(join(d, "assets", "react-Cd2.js"), "y".repeat(100));
  writeFileSync(join(d, "sw.js"), 'precacheAndRoute([{url:"assets/index-Ab_1.js",revision:null},{url:"assets/react-Cd2.js",revision:null}])');
  return d;
}

test("measures the app chunk and the precache list", () => {
  assert.deepEqual(measure(dist(500)), { main: 500, mainFile: "index-Ab_1.js", precache: 600, entries: 2 });
});

test("reads an unminified sw.js too", () => {
  const d = dist(10);
  writeFileSync(join(d, "sw.js"), 'precacheAndRoute([{\n  "url": "assets/index-Ab_1.js",\n  "revision": null\n}])');
  assert.equal(measure(d).entries, 1);
});

test("exits 1 over budget, 0 within", () => {
  const run = (d) => {
    try {
      execFileSync("node", ["scripts/bundle-budget.mjs", d], { stdio: "pipe" });
      return 0;
    } catch (e) {
      return e.status;
    }
  };
  assert.equal(run(dist(MAIN_MAX)), 0);
  assert.equal(run(dist(MAIN_MAX + 1)), 1);
});
