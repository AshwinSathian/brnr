#!/usr/bin/env node
// C5 of docs/plans/brand-site: the app on its new host serves the build just deployed, with the
// headers serve.json gives the PM2 copy, path by path.
//   node scripts/web-live.mjs <old-host-url> <new-host-url>
//   e.g. node scripts/web-live.mjs https://brnr.ashwinsathian.com https://chat.brnr.ashwinsathian.com
// For every file in brnr-web/dist and every app route, on both hosts:
//   - every header serve.json sets is there with its value: on the old host as serve applies
//     them (its "**/*" skips dot paths such as .well-known), on the new host on every path
//   - the body is byte-for-byte the local file (routes: index.html, carrying this build's id)
// and on the new host only:
//   - Cache-Control is what serve.json sets for that file (no-cache, no-transform where it sets none), so the
//     zone's Browser Cache TTL isn't rewriting it (the old host shows that rewrite today)
//   - X-Robots-Tag: noindex, and scripts and styles under /assets/ compressed
//   - Content-Type's media type matches the old host's
// Exit 1 on any miss. Prints paths and header names, never bodies.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, matchesGlob, relative, resolve } from "node:path";

const ROUTES = ["/", "/start", "/chat", "/c", "/privacy", "/no-such-page"];

/** serve.json's headers for a file under dist, as serve matches them (the file served, after rewrites). */
export function serveJsonHeaders(conf, file) {
  const out = {};
  for (const rule of conf.headers)
    if (matchesGlob(file, rule.source)) for (const { key, value } of rule.headers) out[key.toLowerCase()] = value;
  return out;
}

const files = (dist) =>
  readdirSync(dist, { withFileTypes: true, recursive: true })
    .filter((d) => d.isFile())
    .map((d) => relative(dist, join(d.parentPath, d.name)))
    .filter((f) => f !== "_headers" && f !== "index.html");

// The media type alone: Workers send `text/javascript` and no charset where serve sends
// `application/javascript; charset=utf-8`. Scripts, workers and JSON are read as UTF-8 either way,
// and index.html declares its charset.
const mime = (h) => (h.get("content-type") ?? "").split(";")[0].trim().replace(/^application\/javascript$/, "text/javascript");

const sha = (buf) => createHash("sha256").update(buf).digest("hex");

/**
 * Checks the build in `dist` as served at `newBase` (and the PM2 copy at `oldBase`, if given)
 * against serve.json's `conf`. Also run by web-gates.mjs against `wrangler dev` before a deploy.
 */
export async function checkHosts({ oldBase, newBase, dist, conf }) {
  const build = readFileSync(join(dist, "index.html"), "utf8").match(/<meta name="brnr-build" content="([^"]+)"/)?.[1] ?? "dev";
  const everywhere = serveJsonHeaders(conf, "index.html");
  const targets = [...ROUTES.map((p) => [p, "index.html"]), ...files(dist).map((f) => [`/${f}`, f])];
  const hosts = oldBase ? [["old", oldBase], ["new", newBase]] : [["new", newBase]];
  const fails = [];
  let zoneRewrites = 0;

  for (const [path, file] of targets) {
    const want = serveJsonHeaders(conf, file);
    const body = sha(readFileSync(join(dist, file)));
    const got = {};
    for (const [name, base] of hosts) {
      let res;
      try {
        res = await fetch(base + path, { redirect: "manual", headers: { "user-agent": "brnr-web-live" } });
      } catch (e) {
        fails.push(`${name} ${path}: ${e.cause?.code ?? e.message}`);
        continue;
      }
      got[name] = res.headers;
      if (res.status !== 200) {
        fails.push(`${name} ${path}: status ${res.status}`);
        continue;
      }
      if (sha(Buffer.from(await res.arrayBuffer())) !== body) fails.push(`${name} ${path}: body isn't ${file} of build ${build}`);
      // Every header serve.json sets for this file; Cache-Control is checked below, new host only.
      const expect = name === "new" ? { ...everywhere, ...want } : want;
      for (const [h, v] of Object.entries(expect))
        if (h !== "cache-control" && res.headers.get(h) !== v) fails.push(`${name} ${path}: ${h} is ${JSON.stringify(res.headers.get(h))}`);
    }
    if (!got.new) continue;
    const cache = got.new.get("cache-control");
    if (cache !== (want["cache-control"] ?? "no-cache, no-transform")) fails.push(`new ${path}: cache-control ${JSON.stringify(cache)}, serve.json says ${JSON.stringify(want["cache-control"] ?? "(none: no-cache, no-transform)")}`);
    // Edge compression: lost if a no-transform reaches these (see brnr-web/public/_headers).
    if (/^\/assets\/.*\.(js|css)$/.test(path) && !got.new.get("content-encoding")) fails.push(`new ${path}: not compressed`);
    if (got.new.get("x-robots-tag") !== "noindex") fails.push(`new ${path}: x-robots-tag ${JSON.stringify(got.new.get("x-robots-tag"))}`);
    if (got.old && mime(got.old) !== mime(got.new)) fails.push(`new ${path}: content-type ${got.new.get("content-type")}, old ${got.old.get("content-type")}`);
    if (got.old && want["cache-control"] && got.old.get("cache-control") !== want["cache-control"]) zoneRewrites++;
  }
  return { build, paths: targets.length, fails, zoneRewrites };
}

if (import.meta.main) {
  const [oldBase, newBase] = process.argv.slice(2).map((u) => u?.replace(/\/$/, ""));
  if (!oldBase || !newBase) {
    console.error("usage: web-live.mjs <old-host-url> <new-host-url>");
    process.exit(2);
  }
  const web = resolve(import.meta.dirname, "..", "brnr-web");
  const dist = join(web, "dist");
  if (!readFileSync(join(dist, "index.html"), "utf8").includes('name="brnr-build"')) throw new Error("brnr-web/dist has no brnr-build meta: build first");
  const conf = JSON.parse(readFileSync(join(web, "serve.json"), "utf8"));
  const { build, paths, fails, zoneRewrites } = await checkHosts({ oldBase, newBase, dist, conf });
  if (zoneRewrites) console.log(`note: the old host's Cache-Control differs from serve.json on ${zoneRewrites} paths (the zone's Browser Cache TTL)`);
  for (const f of fails) console.error(`FAIL ${f}`);
  console.log(`${fails.length ? "FAIL" : "PASS"} ${paths} paths, build ${build}: ${oldBase} vs ${newBase}`);
  process.exit(fails.length ? 1 : 0);
}
