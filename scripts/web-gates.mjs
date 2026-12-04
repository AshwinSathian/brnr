#!/usr/bin/env node
// Web gates, run by `npm run check:all` and CI. Builds brnr-web into a temp dir (never dist)
// against an API that isn't there (127.0.0.1:9), then:
//   1. bundle budget (scripts/bundle-budget.mjs),
//   2. serves the build with the production headers (brnr-web/serve.json, connect-src pointed
//      at that API) on a free loopback port,
//   3. Lighthouse (mobile) on /, /start and /privacy: perf ≥ 95, a11y 100, best practices ≥ 95,
//   4. the mocked Playwright suite (incl. the axe sweep) against it.
// The real-socket specs (09-*) need the local test stack and run separately (DEVELOPMENT.md).
// Usage: node scripts/web-gates.mjs [--no-e2e]   Exit 1 on any miss.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { measure, MAIN_MAX, PRECACHE_MAX } from "./bundle-budget.mjs";

export const LH_MIN = { performance: 95, accessibility: 100, "best-practices": 95 };
const LIGHTHOUSE = "lighthouse@13.6.0";
const ROUTES = ["/", "/start", "/privacy"];
const NO_API = "http://127.0.0.1:9";

const root = resolve(import.meta.dirname, "..");
const web = join(root, "brnr-web");
const tmp = mkdtempSync(join(tmpdir(), "brnr-gates-"));
const out = join(tmp, "dist");
const fails = [];
let server;

const freePort = () =>
  new Promise((ok) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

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

  const conf = readFileSync(join(web, "serve.json"), "utf8").replace(/connect-src [^;]*/, `connect-src 'self' ${NO_API} ws://127.0.0.1:9`);
  if (!conf.includes(NO_API)) throw new Error("serve.json has no connect-src to rewrite");
  writeFileSync(join(tmp, "serve.json"), conf);

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  server = spawn("node", [join(root, "node_modules/serve/build/main.js"), out, "-l", `tcp://127.0.0.1:${port}`, "-c", "../serve.json", "--no-clipboard", "-L"], { stdio: "ignore" });
  for (let i = 0; i < 50 && !(await fetch(base).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100));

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
  server?.kill();
  rmSync(tmp, { recursive: true, force: true });
}

for (const f of fails) console.error(`FAIL ${f}`);
process.exit(fails.length ? 1 : 0);
