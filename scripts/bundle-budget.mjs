#!/usr/bin/env node
// Bundle budget for a built web dist: the app chunk (assets/index-*.js) and the service
// worker's precache list. Usage: node scripts/bundle-budget.mjs [dist-dir]  (default brnr-web/dist)
// Exit 1 when over budget. Budgets in bytes; kB = 1000 B, KiB = 1024 B.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export const MAIN_MAX = 130_000; // assets/index-*.js, raw
export const PRECACHE_MAX = 800 * 1024; // everything sw.js precaches; three variable fonts (latin, ~100 kB) since 2026-11

/** Sizes of the app chunk and the precache list in `dir`. */
export function measure(dir) {
  const assets = join(dir, "assets");
  const main = readdirSync(assets).filter((f) => /^index-[\w-]+\.js$/.test(f));
  if (main.length !== 1) throw new Error(`expected one assets/index-*.js, found ${main.length}`);
  const sw = readFileSync(join(dir, "sw.js"), "utf8");
  // Minified ({url:"a"}) or not ("url": "a"), as Workbox writes it under each NODE_ENV.
  const urls = [...sw.matchAll(/["']?url["']?\s*:\s*["']([^"']+)["']/g)].map((m) => m[1]);
  if (urls.length === 0) throw new Error("no precache entries in sw.js");
  const precache = urls.reduce((n, u) => n + statSync(join(dir, u)).size, 0);
  return { main: statSync(join(assets, main[0])).size, mainFile: main[0], precache, entries: urls.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] ?? "brnr-web/dist";
  const m = measure(dir);
  const okMain = m.main <= MAIN_MAX;
  const okPre = m.precache <= PRECACHE_MAX;
  console.log(`${okMain ? "ok  " : "OVER"} main chunk ${m.mainFile} ${(m.main / 1000).toFixed(1)} kB (budget ${MAIN_MAX / 1000} kB)`);
  console.log(`${okPre ? "ok  " : "OVER"} precache ${m.entries} entries ${(m.precache / 1024).toFixed(1)} KiB (budget ${PRECACHE_MAX / 1024} KiB)`);
  process.exit(okMain && okPre ? 0 : 1);
}
