#!/usr/bin/env node
// The app as served (the brnr-web Worker, or `wrangler dev` in web-gates.mjs) against the build in
// brnr-web/dist and its _headers, path by path.
//   node scripts/web-live.mjs [base]     default https://chat.brnr.ashwinsathian.com
// For every file in dist and every app route:
//   - status 200 and the body byte for byte the local file (routes: index.html, carrying the
//     build id), so an edge rewrite such as an injected script fails it
//   - every header _headers sets for the path, with `! Name` detaching as Cloudflare does
//   - a floor that doesn't come from _headers, so deleting a rule there can't pass: noindex,
//     the CSP's frame-ancestors/script-src/object-src, HSTS of a year or more, no-cache on
//     pages, sw.js and the manifest, and a connect-src that starts with 'self' (a release since
//     cf-backend S6 names nothing else, which web-gates.mjs checks of each build)
//   - scripts and styles under /assets/ compressed (lost if a no-transform reaches them)
// Exit 1 on any miss. Prints paths and header names, never bodies.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { headersFor } from "./site-live.mjs";

const ROUTES = ["/", "/start", "/chat", "/c", "/privacy", "/no-such-page"];

const sha = (buf) => createHash("sha256").update(buf).digest("hex");

const UNCACHED = /^\/(?:[^./]*|sw\.js|manifest\.json|index\.html)$/;

/** Headers every response must carry whatever _headers says. */
export function floor(path, h) {
  const f = [];
  const csp = h.get("content-security-policy") ?? "";
  if (h.get("x-robots-tag") !== "noindex") f.push("x-robots-tag isn't noindex");
  // Turnstile (adversarial review W3) is the one other origin a script or frame may come from.
  const exact = ["frame-ancestors 'none'", "script-src 'self' https://challenges.cloudflare.com", "frame-src https://challenges.cloudflare.com", "object-src 'none'"];
  for (const d of exact) if (!csp.split(/;\s*/).includes(d)) f.push(`CSP lacks ${d}`);
  if (!csp.split(/;\s*/).some((d) => d === "connect-src 'self'" || d.startsWith("connect-src 'self' "))) f.push("CSP connect-src doesn't start with 'self'");
  const age = Number(h.get("strict-transport-security")?.match(/max-age=(\d+); includeSubDomains/)?.[1] ?? 0);
  if (age < 31536000) f.push("HSTS under a year or without includeSubDomains");
  if (UNCACHED.test(path) && h.get("cache-control") !== "no-cache, no-transform") f.push(`cache-control is ${JSON.stringify(h.get("cache-control"))}`);
  return f;
}

/** Checks the build in `dist` as served at `base`. Also run by web-gates.mjs against `wrangler dev`. */
export async function checkHosts({ base, dist }) {
  const build = readFileSync(join(dist, "index.html"), "utf8").match(/<meta name="brnr-build" content="([^"]+)"/)?.[1] ?? "dev";
  const rules = readFileSync(join(dist, "_headers"), "utf8");
  const files = readdirSync(dist, { withFileTypes: true, recursive: true })
    .filter((d) => d.isFile())
    .map((d) => relative(dist, join(d.parentPath, d.name)))
    .filter((f) => f !== "_headers" && f !== "index.html");
  const targets = [...ROUTES.map((p) => [p, "index.html"]), ...files.map((f) => [`/${f}`, f])];
  const fails = [];

  for (const [path, file] of targets) {
    let res;
    try {
      res = await fetch(base + path, { redirect: "manual", headers: { "user-agent": "brnr-web-live" } });
    } catch (e) {
      fails.push(`${path}: ${e.cause?.code ?? e.message}`);
      continue;
    }
    if (res.status !== 200) {
      fails.push(`${path}: status ${res.status}`);
      continue;
    }
    if (sha(Buffer.from(await res.arrayBuffer())) !== sha(readFileSync(join(dist, file)))) fails.push(`${path}: body isn't ${file} of build ${build}`);
    for (const [h, v] of Object.entries(headersFor(rules, path)))
      if (res.headers.get(h) !== v) fails.push(`${path}: ${h} is ${JSON.stringify(res.headers.get(h))}`);
    if (/^\/assets\/.*\.(js|css)$/.test(path) && !res.headers.get("content-encoding")) fails.push(`${path}: not compressed`);
    fails.push(...floor(path, res.headers).map((m) => `${path}: ${m}`));
  }
  return { build, paths: targets.length, fails };
}

if (import.meta.main) {
  const base = (process.argv[2] ?? "https://chat.brnr.ashwinsathian.com").replace(/\/$/, "");
  const dist = resolve(import.meta.dirname, "..", "brnr-web", "dist");
  if (!readFileSync(join(dist, "index.html"), "utf8").includes('name="brnr-build"')) throw new Error("brnr-web/dist has no brnr-build meta: build first");
  const { build, paths, fails } = await checkHosts({ base, dist });
  for (const f of fails) console.error(`FAIL ${f}`);
  console.log(`${fails.length ? "FAIL" : "PASS"} ${paths} paths, build ${build}: ${base}`);
  process.exit(fails.length ? 1 : 0);
}
