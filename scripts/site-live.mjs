#!/usr/bin/env node
// C6 of docs/plans/brand-site: the brand site live on its host serves the build in brnr-site/dist,
// with the headers its _headers gives each path.
//   node scripts/site-live.mjs [base]       default https://brnr.ashwinsathian.com
//   node scripts/site-live.mjs --old-origin-closed   also C8 (S4): see checkOldOriginClosed
// Checks, from outside:
//   - the three pages, every other file in dist (sw.js, robots.txt, sitemap.xml, security.txt,
//     fonts...) and an unknown path (404 with 404.html): status, and the body byte for byte, so
//     an edge rewrite (JavaScript Detections, Web Analytics, managed robots.txt) fails it
//   - every header _headers sets for the path, with `! Name` detaching as Cloudflare does
//   - each old app path is a 301 to the chat host
// Exit 1 on any miss. Prints paths and header names, never bodies.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { CHAT, PAGES, REDIRECTS, SITE } from "./site-gates.mjs";

/** The headers `_headers` gives `path`: rules in file order, values joined, `! Name` detaching. */
export function headersFor(text, path) {
  const out = {};
  for (const block of text.split(/\n(?=\S)/)) {
    const [rule, ...lines] = block.trim().split("\n");
    if (!rule || rule.startsWith("#") || !new RegExp(`^${rule.trim().replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`).test(path)) continue;
    for (const line of lines.map((l) => l.trim())) {
      const detach = line.match(/^!\s*(.+)$/);
      if (detach) delete out[detach[1].toLowerCase()];
      const m = !detach && line.match(/^([^:#]+):\s*(.*)$/);
      if (m) out[m[1].toLowerCase()] = out[m[1].toLowerCase()] ? `${out[m[1].toLowerCase()]}, ${m[2]}` : m[2];
    }
  }
  return out;
}

const sha = (buf) => createHash("sha256").update(buf).digest("hex");

export async function checkSite(base, dist) {
  const rules = readFileSync(join(dist, "_headers"), "utf8");
  const files = readdirSync(dist, { withFileTypes: true, recursive: true })
    .filter((d) => d.isFile())
    .map((d) => relative(dist, join(d.parentPath, d.name)))
    .filter((f) => !f.endsWith(".html") && f !== "_headers" && f !== "_redirects");
  const targets = [
    ...Object.entries(PAGES).map(([p, f]) => [p, f, 200]),
    ["/no-such-page", "404.html", 404],
    ...files.map((f) => [`/${f}`, f, 200]),
  ];
  const fails = [];
  const get = async (path) => {
    try {
      return await fetch(base + path, { redirect: "manual", headers: { "user-agent": "brnr-site-live" } });
    } catch (e) {
      fails.push(`${path}: ${e.cause?.code ?? e.message}`);
    }
  };

  for (const [path, file, status] of targets) {
    const res = await get(path);
    if (!res) continue;
    if (res.status !== status) fails.push(`${path}: status ${res.status}, want ${status}`);
    const body = Buffer.from(await res.arrayBuffer());
    if (sha(body) !== sha(readFileSync(join(dist, file))))
      fails.push(`${path}: body isn't dist/${file}${body.includes("challenge-platform") ? " (Cloudflare injected a script)" : ""}`);
    // A browser refuses a service worker update that isn't JavaScript, and returning visitors
    // would keep the old app.
    if (path === "/sw.js" && !/javascript/.test(res.headers.get("content-type") ?? "")) fails.push("/sw.js: not served as JavaScript");
    for (const [h, v] of Object.entries(headersFor(rules, path)))
      if (res.headers.get(h) !== v) fails.push(`${path}: ${h} is ${JSON.stringify(res.headers.get(h))}`);
  }
  for (const [from, to] of REDIRECTS) {
    const res = await get(from);
    if (res && (res.status !== 301 || res.headers.get("location") !== to)) fails.push(`${from}: ${res.status} to ${res.headers.get("location")}, want 301 to ${to}`);
  }
  return { checked: targets.length + REDIRECTS.length, fails };
}

const API = "https://brnr-api.ashwinsathian.com";

/**
 * C8: brnr. is no longer an app origin. The API's REST and socket.io handshake, and the fallback
 * Worker's status, give CORS to the chat host and not to brnr.; nothing serves the old app on
 * this machine (127.0.0.1:4174).
 */
export async function checkOldOriginClosed() {
  const fails = [];
  const probes = [
    ["GET", "/v1/health"],
    ["OPTIONS", "/v1/auth/burner"],
    ["GET", "/socket.io/?EIO=4&transport=polling"],
    ["GET", "/__brnr/status"],
  ];
  for (const [method, path] of probes)
    for (const [origin, allowed] of [[SITE, false], [CHAT, true]]) {
      const headers = { origin, "user-agent": "brnr-site-live" };
      if (method === "OPTIONS") Object.assign(headers, { "access-control-request-method": "POST", "access-control-request-headers": "content-type" });
      const res = await fetch(API + path, { method, headers }).catch((e) => fails.push(`${method} ${path} from ${origin}: ${e.cause?.code ?? e.message}`));
      if (!res) continue;
      const acao = res.headers.get("access-control-allow-origin");
      if (allowed ? acao !== origin : acao === origin || acao === "*") fails.push(`${method} ${path} from ${origin}: access-control-allow-origin ${JSON.stringify(acao)}`);
    }
  const old = await fetch("http://127.0.0.1:4174/").then(() => true, () => false);
  if (old) fails.push("something still serves on 127.0.0.1:4174 (the old app's PM2 copy)");
  return { checked: probes.length * 2 + 1, fails };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const closed = process.argv.includes("--old-origin-closed");
  const base = (process.argv.slice(2).find((a) => !a.startsWith("--")) ?? SITE).replace(/\/$/, "");
  const site = await checkSite(base, resolve(import.meta.dirname, "../brnr-site/dist"));
  const origin = closed ? await checkOldOriginClosed() : { checked: 0, fails: [] };
  const checked = site.checked + origin.checked;
  const fails = [...site.fails, ...origin.fails];
  for (const f of fails) console.error(`FAIL ${f}`);
  console.log(`${base}: ${checked} paths, ${fails.length} failures`);
  process.exit(fails.length ? 1 : 0);
}
