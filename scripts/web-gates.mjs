#!/usr/bin/env node
// Web gates, run by `npm run check:all` and CI. Builds brnr-web into a temp dir (never dist), then:
//   1. bundle budget (scripts/bundle-budget.mjs),
//   2. fails if the build's _headers allow any connect-src but 'self', or the built JS names the
//      old API host (`brnr-api.`): the app calls its own origin,
//   3. serves the build as production does: `wrangler dev` with brnr-web/wrangler.jsonc (its
//      script, with no brnr-worker behind the binding) and the build's _headers, on a free port,
//   4. checks every path's body and headers against the build and its _headers
//      (scripts/web-live.mjs, the same check run live after a deploy),
//   5. Lighthouse (mobile) on / and /start: perf ≥ 95, a11y 100, best practices ≥ 95,
//   6. the mocked Playwright suite (incl. the axe sweep) against it.
// The real-stack specs run separately: `bash scripts/e2e-stack.sh real` (C11, DEVELOPMENT.md).
// Usage: node scripts/web-gates.mjs [--no-e2e]   Exit 1 on any miss.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { measure, MAIN_MAX, PRECACHE_MAX } from "./bundle-budget.mjs";
import { serveSite } from "./site-gates.mjs";
import { checkHosts } from "./web-live.mjs";

export const LH_MIN = { performance: 95, accessibility: 100, "best-practices": 95 };
const LIGHTHOUSE = "lighthouse@13.6.0";
const ROUTES = ["/", "/start"];
// brnr-web's deploy pin (brnr-web/package.json), which runs its script as production does.
const WRANGLER = "wrangler@4.171.0";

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
    env: { ...process.env, NODE_ENV: "production" },
  });

  const m = measure(out);
  console.log(`bundle   main chunk ${(m.main / 1000).toFixed(1)} kB (≤ ${MAIN_MAX / 1000}), precache ${(m.precache / 1024).toFixed(1)} KiB (≤ ${PRECACHE_MAX / 1024})`);
  if (m.main > MAIN_MAX) fails.push(`main chunk ${m.main} B > ${MAIN_MAX} B`);
  if (m.precache > PRECACHE_MAX) fails.push(`precache ${m.precache} B > ${PRECACHE_MAX} B`);
  // The display and body faces are preloaded (vite.config.ts PRELOAD); a renamed font file
  // silently drops out of that pattern.
  const preloads = (readFileSync(join(out, "index.html"), "utf8").match(/rel="preload"[^>]*as="font"/g) ?? []).length;
  if (preloads !== 2) fails.push(`font preloads ${preloads}, expected 2 (display and body)`);

  // The app calls its own origin only (cf-backend, Worker-to-Worker): the build's _headers say so.
  const connect = readFileSync(join(out, "_headers"), "utf8").match(/connect-src [^;\n]*/g) ?? [];
  if (connect.length !== 1 || connect[0] !== "connect-src 'self'") fails.push(`_headers connect-src is ${JSON.stringify(connect)}, not 'self' alone`);
  const named = readdirSync(out, { recursive: true }).filter((f) => /\.m?js$/.test(f) && readFileSync(join(out, f), "utf8").includes("brnr-api."));
  if (named.length) fails.push(`built JS names brnr-api.: ${named.join(", ")}`);

  // The Worker's own config, minus its domain, pointed at this build and its script.
  const worker = JSON.parse(readFileSync(join(web, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
  delete worker.routes;
  worker.assets.directory = "./dist";
  worker.main = join(web, worker.main);
  writeFileSync(join(tmp, "wrangler.json"), JSON.stringify(worker));
  server = await serveSite(tmp, undefined, WRANGLER);
  const { base } = server;

  const live = await checkHosts({ base, dist: out });
  console.log(`headers  ${live.paths} paths against the build and _headers${live.fails.length ? `: ${live.fails.length} misses` : ""}`);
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
