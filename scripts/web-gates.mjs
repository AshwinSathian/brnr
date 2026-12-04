#!/usr/bin/env node
// Web gates, run by `npm run check:all` and CI. Builds brnr-web into a temp dir (never dist)
// against an API that isn't there (127.0.0.1:9), then:
//   1. bundle budget (scripts/bundle-budget.mjs),
//   2. serves the build as production does: `wrangler dev` with brnr-web/wrangler.jsonc's asset
//      settings and the build's _headers (connect-src pointed at that API), on a free port,
//   3. checks every path's headers against serve.json, which the PM2 copy on brnr. still uses
//      (scripts/web-live.mjs, the same check C5 runs live),
//   4. Lighthouse (mobile) on /, /start and /privacy: perf ≥ 95, a11y 100, best practices ≥ 95,
//   5. the mocked Playwright suite (incl. the axe sweep) against it.
// The real-socket specs (09-*) need the local test stack and run separately (DEVELOPMENT.md).
// Usage: node scripts/web-gates.mjs [--no-e2e]   Exit 1 on any miss.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { measure, MAIN_MAX, PRECACHE_MAX } from "./bundle-budget.mjs";
import { serveSite } from "./site-gates.mjs";
import { checkHosts } from "./web-live.mjs";

export const LH_MIN = { performance: 95, accessibility: 100, "best-practices": 95 };
const LIGHTHOUSE = "lighthouse@13.6.0";
const ROUTES = ["/", "/start", "/privacy"];
const NO_API = "http://127.0.0.1:9";
const toNoApi = (text) => text.replace(/connect-src [^;\n]*/, `connect-src 'self' ${NO_API} ws://127.0.0.1:9`);

const root = resolve(import.meta.dirname, "..");
const web = join(root, "brnr-web");
const tmp = mkdtempSync(join(tmpdir(), "brnr-gates-"));
const out = join(tmp, "dist");
const fails = [];
let server;

try {
  execFileSync("npx", ["vite", "build", "--outDir", out, "--emptyOutDir"], {
    cwd: web,
    stdio: "pipe",
    // NODE_ENV=production: CI runs with NODE_ENV=test, which changes the build; measure what ships.
    env: { ...process.env, NODE_ENV: "production", VITE_API_BASE_URL: NO_API, VITE_WS_BASE_URL: NO_API },
  });

  const m = measure(out);
  console.log(`bundle   main chunk ${(m.main / 1000).toFixed(1)} kB (≤ ${MAIN_MAX / 1000}), precache ${(m.precache / 1024).toFixed(1)} KiB (≤ ${PRECACHE_MAX / 1024})`);
  if (m.main > MAIN_MAX) fails.push(`main chunk ${m.main} B > ${MAIN_MAX} B`);
  if (m.precache > PRECACHE_MAX) fails.push(`precache ${m.precache} B > ${PRECACHE_MAX} B`);
  // The display and body faces are preloaded (vite.config.ts PRELOAD); a renamed font file
  // silently drops out of that pattern.
  const preloads = (readFileSync(join(out, "index.html"), "utf8").match(/rel="preload"[^>]*as="font"/g) ?? []).length;
  if (preloads !== 2) fails.push(`font preloads ${preloads}, expected 2 (display and body)`);

  const rawHeaders = readFileSync(join(out, "_headers"), "utf8");
  const rawConf = readFileSync(join(web, "serve.json"), "utf8");
  // Compared before the rewrite below, which would make any two values equal.
  const connectSrc = (t) => t.match(/connect-src [^;\n"]*/)?.[0];
  if (connectSrc(rawHeaders) !== connectSrc(rawConf)) fails.push(`connect-src: _headers has "${connectSrc(rawHeaders)}", serve.json "${connectSrc(rawConf)}"`);
  const headers = toNoApi(rawHeaders);
  const conf = toNoApi(rawConf);
  if (!headers.includes(NO_API) || !conf.includes(NO_API)) throw new Error("_headers or serve.json has no connect-src to rewrite");
  writeFileSync(join(out, "_headers"), headers);
  // The Worker's own config, minus its domain, pointed at this build.
  const worker = JSON.parse(readFileSync(join(web, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
  delete worker.routes;
  worker.assets.directory = "./dist";
  writeFileSync(join(tmp, "wrangler.json"), JSON.stringify(worker));
  server = await serveSite(tmp);
  const { base } = server;

  const live = await checkHosts({ newBase: base, dist: out, conf: JSON.parse(conf) });
  console.log(`headers  ${live.paths} paths against serve.json${live.fails.length ? `: ${live.fails.length} misses` : ""}`);
  fails.push(...live.fails.map((f) => `headers ${f}`));

  // One discarded warm-up run (a cold runner scores the first page low), then up to 3 runs a
  // route, keeping each category's best: Lighthouse CI's "optimistic" aggregation.
  const lighthouse = (route, json) =>
    execFileSync("npx", ["-y", LIGHTHOUSE, base + route, "--quiet", "--chrome-flags=--headless=new", "--output=json", `--output-path=${json}`, "--only-categories=performance,accessibility,best-practices"], { stdio: "pipe" });
  lighthouse("/", join(tmp, "lh-warmup.json"));
  for (const route of ROUTES) {
    const best = Object.fromEntries(Object.keys(LH_MIN).map((k) => [k, 0]));
    for (let run = 0; run < 3 && Object.entries(LH_MIN).some(([k, min]) => best[k] < min); run++) {
      const json = join(tmp, `lh-${route.replace(/\W/g, "_")}-${run}.json`);
      lighthouse(route, json);
      const cats = JSON.parse(readFileSync(json, "utf8")).categories;
      for (const k of Object.keys(LH_MIN)) best[k] = Math.max(best[k], Math.round(cats[k].score * 100));
    }
    console.log(`lh ${route.padEnd(9)} ${Object.entries(best).map(([k, v]) => `${k} ${v}`).join(", ")}`);
    for (const [k, min] of Object.entries(LH_MIN)) if (best[k] < min) fails.push(`${route} ${k} ${best[k]} < ${min}`);
  }

  if (!process.argv.includes("--no-e2e")) {
    try {
      const res = execFileSync("npx", ["playwright", "test", "--project=chromium", "--reporter=line"], { cwd: web, stdio: "pipe", env: { ...process.env, E2E_BASE_URL: base } }).toString();
      console.log(`e2e      ${res.match(/\d+ passed[^\n]*/)?.[0] ?? "passed"}`);
    } catch (e) {
      const txt = `${e.stdout ?? ""}`;
      console.error(txt.split("\n").filter((l) => /^\s+\d+\) |\d+ (failed|passed)/.test(l)).join("\n"));
      fails.push("mocked e2e failed");
    }
  }
} catch (e) {
  fails.push(String(e?.message ?? e).split("\n")[0]);
} finally {
  server?.stop();
  rmSync(tmp, { recursive: true, force: true });
}

for (const f of fails) console.error(`FAIL ${f}`);
process.exit(fails.length ? 1 : 0);
