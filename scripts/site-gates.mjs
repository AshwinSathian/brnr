#!/usr/bin/env node
// Brand site gates (docs/plans/brand-site/SPEC.md), run by `npm -w brnr-site run check` (C1)
// and `npm -w brnr-site run lighthouse` (C2). They check the built site in brnr-site/dist:
//   static (default): no JavaScript but the Speculation Rules block and the self-removing
//     sw.js; byte budgets; one inline <style> whose hash is in the CSP; head tags per page;
//     JSON-LD that mirrors the visible questions; robots, sitemap, llms.txt, security.txt,
//     _headers and _redirects as the spec words them; internal links that resolve.
//   --lighthouse: serves dist with `wrangler dev` and runs Lighthouse (mobile) on each page.
// The banned-claims scan and its allowed sentences live in site-gates.test.mjs.
// Usage: node scripts/site-gates.mjs [--lighthouse]   Exit 1 on any miss.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";

export const SITE = "https://brnr.ashwinsathian.com";
export const CHAT = "https://chat.brnr.ashwinsathian.com";
export const WRANGLER = "wrangler@4.171.0";
const LIGHTHOUSE = "lighthouse@13.6.0";
export const PAGES = { "/": "index.html", "/security": "security.html", "/privacy": "privacy.html" };
export const HTML_GZIP_MAX = 30 * 1024;
export const FONTS_MAX = 90 * 1024;
export const IMAGE_MAX = 10 * 1024;
export const LH_MIN = { performance: 98, accessibility: 100, "best-practices": 100, seo: 100 };
export const AI_BOTS = ["OAI-SearchBot", "GPTBot", "ChatGPT-User", "Claude-SearchBot", "ClaudeBot", "Claude-User", "PerplexityBot", "Google-Extended", "Applebot-Extended"];
export const REDIRECTS = [
  ["/c", `${CHAT}/c`],
  ["/chat", `${CHAT}/chat`],
  ["/start", `${CHAT}/`],
];

/** The security contact, from SECURITY.md (the one place it's written). */
export function securityContact(root = resolve(import.meta.dirname, "..")) {
  const m = readFileSync(join(root, "SECURITY.md"), "utf8").match(/^\*\*Contact:\*\* (\S+@\S+)/m);
  if (!m) throw new Error("SECURITY.md has no **Contact:** line");
  return m[1];
}

// Words the copy must never use (SPEC.md "Never write"), case-insensitive.
export const BANNED = [
  /unhackable/i, /military[- ]grade/i, /unbreakable/i, /audited/i, /fully anonymous/i, /untraceable/i,
  /zero[- ]knowledge/i, /open[- ]source/i, /signal protocol/i, /quantum[- ]proof/i, /nobody can ever read/i,
  /self[- ]destruct/i,
];

/** Text a reader or a crawler sees: tags dropped, JSON-LD and meta content kept, entities decoded. */
export function visibleText(html) {
  return decode(
    html
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script type="speculationrules">[\s\S]*?<\/script>/gi, " ")
      .replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi, (_, json) => ` ${jsonStrings(JSON.parse(json)).join(" ")} `)
      .replace(/<meta [^>]*content="([^"]*)"[^>]*>/gi, "\n$1\n")
      // A block ends a sentence even without a full stop (a heading, a table cell).
      .replace(/<\/?(h[1-6]|p|li|td|th|dt|dd|summary|caption|figcaption|title|tr|div|section|header|footer|nav)\b[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  ).replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

const jsonStrings = (v) => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(jsonStrings) : []);

export function decode(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

/** Sentences that hit a banned word and aren't one of the allowed sentences, verbatim. */
export function findBannedClaims(text, allowed) {
  const ok = new Set(allowed);
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => BANNED.some((re) => re.test(s)) && !ok.has(s));
}

const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
const metas = (html) => html.match(/<meta [^>]*>/g) ?? [];
const meta = (html, key, value) => metas(html).find((m) => attr(m, key) === value);
// The one link out: the privacy page cites Turnstile's terms, which the app's "Start a chat" runs
// under. Only as a link; nothing on the site may load from another origin.
const TURNSTILE_TERMS = /<a href="https:\/\/www\.cloudflare\.com\/turnstile-privacy-policy\/">/g;
/** The only other links every page may carry: BRNR's source and its crypto library's (AGPL-3.0 §13). */
const SOURCE_LINKS = /<a href="https:\/\/github\.com\/AshwinSathian\/brnr(-e2ee)?">/g;
const OTHER_ORIGIN = /https?:\/\/(?!brnr\.ashwinsathian\.com|chat\.brnr\.ashwinsathian\.com|schema\.org)[a-z0-9.-]+\.[a-z]{2,}[^"\s<]*/i;

/** Every check on one page's HTML. Returns failure strings. */
export function checkPage(path, html, { styleHash }) {
  const f = [];
  const at = (msg) => f.push(`${path}: ${msg}`);
  if (!/^<!doctype html>/i.test(html)) at("no doctype");
  if (!/<html lang="en"/.test(html)) at('no <html lang="en">');
  if (!meta(html, "name", "viewport")) at("no viewport meta");

  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  for (const s of scripts) if (!/^<script type="(speculationrules|application\/ld\+json)">$/.test(s)) at(`script not allowed: ${s}`);
  if (scripts.filter((s) => s.includes("speculationrules")).length > 1) at("more than one speculationrules block");
  const rules = html.match(/<script type="speculationrules">([\s\S]*?)<\/script>/)?.[1];
  if (rules) {
    const r = JSON.parse(rules);
    const urls = (r.prefetch ?? []).flatMap((p) => p.urls ?? []);
    if (Object.keys(r).join() !== "prefetch" || urls.join() !== `${CHAT}/` || r.prefetch.some((p) => p.eagerness !== "moderate"))
      at(`speculation rules must only prefetch ${CHAT}/ with moderate eagerness: ${rules.trim()}`);
  }
  if (/\son[a-z]+=/i.test(html)) at("inline event handler");
  if (/<link [^>]*rel="stylesheet"/.test(html)) at("external stylesheet");
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)];
  if (styles.length !== 1) at(`expected one <style>, found ${styles.length}`);
  else if (sha256(styles[0][1]) !== styleHash) at("inline style hash is not the one in _headers");
  if (/\sstyle="/.test(html)) at("style attribute (the CSP allows only the hashed <style>)");
  if (/<img\b[^>]*og-image/.test(html)) at("page loads the OG image");
  const other = html.replace(/mailto:[^"]+/g, "").replace(SOURCE_LINKS, "").replace(path === "/privacy" ? TURNSTILE_TERMS : /$^/, "").match(OTHER_ORIGIN);
  if (other) at(`links or loads another origin: ${other[0]}`);
  const preload = (html.match(/<link [^>]*rel="preload"[^>]*>/g) ?? []).filter((l) => attr(l, "as") === "font");
  // Both faces: a late body face moved bold inline text (PLAN.md Log, 2026-12-05).
  const faces = preload.map((l) => attr(l, "href") ?? "").sort();
  if (preload.length !== 2 || !/display/.test(faces[0]) || !/figtree/.test(faces[1]) || !preload.every((l) => /\scrossorigin[\s>]/.test(l)))
    at("expected two crossorigin font preloads, the display and body faces");

  const gz = gzipSync(html).length;
  if (gz > HTML_GZIP_MAX) at(`${gz} B gzipped > ${HTML_GZIP_MAX}`);

  const title = html.match(/<title>([\s\S]*?)<\/title>/)?.[1];
  if (!title) at("no <title>");
  const h1 = html.match(/<h1\b/g)?.length ?? 0;
  if (h1 !== 1) at(`expected one <h1>, found ${h1}`);
  if (path === "/404") {
    if (!/content="noindex"/.test(meta(html, "name", "robots") ?? "")) at("404 must be noindex");
    return f;
  }
  if (path !== "/" && !title?.endsWith(" · BRNR")) at(`inner page title must end in " · BRNR": ${title}`);
  const desc = decode(attr(meta(html, "name", "description") ?? "", "content") ?? "");
  if (desc.length < 140 || desc.length > 160) at(`description is ${desc.length} characters, want 140–160: ${desc}`);
  const url = path === "/" ? `${SITE}/` : `${SITE}${path}`;
  const canonical = html.match(/<link rel="canonical" href="([^"]+)">/)?.[1];
  if (canonical !== url) at(`canonical ${canonical}, want ${url}`);
  const og = (p) => attr(meta(html, "property", `og:${p}`) ?? "", "content");
  if (og("url") !== url) at(`og:url ${og("url")}, want ${url}`);
  if (og("site_name") !== "BRNR") at("og:site_name must be BRNR");
  if (!og("title") || !og("description") || og("type") !== "website") at("og:title, og:description and og:type website are required");
  if (og("image") !== `${SITE}/og-image.png` || !og("image:alt")) at("og:image must be the absolute og-image.png, with og:image:alt");
  if (attr(meta(html, "name", "twitter:card") ?? "", "content") !== "summary_large_image") at("twitter:card must be summary_large_image");
  if (/aggregateRating|"review"/i.test(html)) at("ratings or reviews in markup");
  return f;
}

/** JSON-LD on the home page: WebSite, WebApplication (free, no ratings), FAQPage = visible questions. */
export function checkJsonLd(html) {
  const f = [];
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  const graph = blocks.flatMap((b) => b["@graph"] ?? [b]);
  const byType = (t) => graph.find((n) => n["@type"] === t);
  const site = byType("WebSite");
  if (site?.name !== "BRNR" || site?.url !== `${SITE}/`) f.push("JSON-LD WebSite must name BRNR at the site's url");
  const app = byType("WebApplication");
  if (!app || app.url !== `${CHAT}/` || app.applicationCategory !== "CommunicationApplication" || app.operatingSystem !== "Any modern web browser" || String(app.offers?.price) !== "0")
    f.push("JSON-LD WebApplication must have the chat url, CommunicationApplication, 'Any modern web browser' and offers price 0");
  const faq = byType("FAQPage");
  const visible = [...html.matchAll(/<details[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)].map((m) => ({
    q: visibleText(m[1]).replace(/\n/g, " "),
    a: visibleText(m[2]).replace(/\n/g, " "),
  }));
  const marked = (faq?.mainEntity ?? []).map((e) => ({ q: e.name, a: e.acceptedAnswer?.text }));
  if (visible.length < 6 || visible.length > 8) f.push(`${visible.length} visible questions, want 6 to 8`);
  if (JSON.stringify(visible) !== JSON.stringify(marked)) f.push(`FAQPage doesn't match the visible questions word for word:\n  visible ${JSON.stringify(visible)}\n  marked  ${JSON.stringify(marked)}`);
  for (const { q, a } of visible) if (a.split(/(?<=[.!?])\s+/).length > 2) f.push(`answer longer than two sentences: ${q}`);
  return f;
}

/** _headers as blocks: { path: { lower-case name: value } }. */
export function parseHeaders(text) {
  return Object.fromEntries(
    text.split(/\n(?=\S)/).map((b) => b.trim()).filter((b) => b && !b.startsWith("#")).map((b) => {
      const [path, ...lines] = b.split("\n");
      return [path.trim(), Object.fromEntries(lines.map((l) => l.trim().match(/^([^:]+):\s*(.*)$/)).filter(Boolean).map(([, k, v]) => [k.toLowerCase(), v]))];
    }),
  );
}

// SPEC.md's CSP plus connect-src 'self': Lighthouse fetches robots.txt from inside the page, and
// without it the SEO audit fails. The page runs no script, so it opens nothing.
export const cspFor = (styleHash) =>
  `default-src 'none'; connect-src 'self'; style-src 'sha256-${styleHash}'; font-src 'self'; img-src 'self'; script-src 'inline-speculation-rules'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

export function checkHeaders(text, styleHash) {
  const f = [];
  const blocks = parseHeaders(text);
  const all = blocks["/*"] ?? {};
  if (all["content-security-policy"] !== cspFor(styleHash)) f.push(`CSP is\n  ${all["content-security-policy"]}\nwant\n  ${cspFor(styleHash)}`);
  if (!/max-age=\d{8,}; includeSubDomains/.test(all["strict-transport-security"] ?? "")) f.push("HSTS with a year or more and includeSubDomains is required");
  if (all["referrer-policy"] !== "no-referrer") f.push("Referrer-Policy must be no-referrer");
  if (all["x-content-type-options"] !== "nosniff") f.push("X-Content-Type-Options must be nosniff");
  if (all["cross-origin-opener-policy"] !== "same-origin") f.push("COOP must be same-origin");
  const pp = all["permissions-policy"] ?? "";
  for (const feature of ["camera", "microphone", "geolocation", "payment", "usb", "browsing-topics"])
    if (!pp.includes(`${feature}=()`)) f.push(`Permissions-Policy must deny ${feature}`);
  if (/=\((?!\))/.test(pp)) f.push("Permissions-Policy allows something");
  // no-transform keeps Cloudflare's JavaScript Detections (Bot Fight Mode) from injecting a
  // script into the HTML, 404s included, so /* carries it (PLAN.md Log, 2026-12-05).
  if (all["cache-control"] !== "no-cache, no-transform") f.push("/* must be Cache-Control: no-cache, no-transform");
  // Rules that both match join their values with a comma: /fonts/* must detach /*'s first.
  if (!/^\/fonts\/\*\n  ! Cache-Control\n  Cache-Control: [^\n]*immutable/m.test(text)) f.push("/fonts/* must detach Cache-Control, then be immutable");
  for (const [p, b] of Object.entries(blocks)) if (p !== "/*" && p !== "/fonts/*" && "cache-control" in b) f.push(`${p} sets Cache-Control again (it joins /*'s)`);
  return f;
}

export function checkRedirects(text) {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => l.split(/\s+/));
  const want = REDIRECTS.map(([from, to]) => [from, to, "301"]);
  return JSON.stringify(lines) === JSON.stringify(want) ? [] : [`_redirects is ${JSON.stringify(lines)}, want ${JSON.stringify(want)}`];
}

export function checkRobots(text) {
  const f = [];
  const groups = text.split(/\n\s*\n/).map((g) => g.trim());
  const allows = (agent) => groups.some((g) => g.split("\n").some((l) => l.trim() === `User-agent: ${agent}`) && /^Allow: \/$/m.test(g) && !/^Disallow: ./m.test(g));
  for (const a of ["*", ...AI_BOTS]) if (!allows(a)) f.push(`robots.txt must Allow: / for ${a}`);
  if (!text.includes(`Sitemap: ${SITE}/sitemap.xml`)) f.push("robots.txt must list the sitemap");
  return f;
}

export function checkSitemap(text, today) {
  const locs = [...text.matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)];
  const want = Object.keys(PAGES).map((p) => (p === "/" ? `${SITE}/` : `${SITE}${p}`));
  const f = [];
  if (JSON.stringify(locs.map((m) => m[1])) !== JSON.stringify(want)) f.push(`sitemap lists ${locs.map((m) => m[1])}, want ${want}`);
  if (locs.some((m) => m[2] !== today)) f.push(`sitemap lastmod must be the build date ${today}`);
  return f;
}

export function checkSecurityTxt(text, contact, now = new Date()) {
  const f = [];
  const field = (k) => text.match(new RegExp(`^${k}: (.+)$`, "m"))?.[1];
  if (field("Contact") !== `mailto:${contact}`) f.push("security.txt Contact must be SECURITY.md's");
  const days = (Date.parse(field("Expires") ?? "") - now.getTime()) / 864e5;
  if (!(days > 330 && days <= 366)) f.push(`security.txt Expires must be about a year out, is ${field("Expires")}`);
  if (field("Canonical") !== `${SITE}/.well-known/security.txt`) f.push("security.txt Canonical");
  if (field("Policy") !== `${SITE}/security#report`) f.push("security.txt Policy must be the Security page's report section");
  if (field("Preferred-Languages") !== "en") f.push("security.txt Preferred-Languages");
  return f;
}

// ZTO-3: a warrant canary that isn't renewed reads as a legal event. The owner renews the month on
// the Privacy page (MAINTENANCE.md, Monthly); this fails once it is two months old, so a missed
// month blocks check:all (and so a push) before it becomes two.
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function canaryAge(html, now) {
  const m = /As of <strong>(\w+) (\d{4})<\/strong>/.exec(html);
  const month = MONTHS.indexOf(m?.[1] ?? "");
  if (month < 0) return Infinity;
  return (now.getFullYear() - Number(m[2])) * 12 + now.getMonth() - month;
}

export function checkLlms(text) {
  const f = [];
  if (!/^# BRNR\n/.test(text)) f.push("llms.txt must start with '# BRNR'");
  for (const p of Object.keys(PAGES)) if (!text.includes(`(${p === "/" ? `${SITE}/` : `${SITE}${p}`})`)) f.push(`llms.txt must link ${p}`);
  return f;
}

export const sha256 = (s) => createHash("sha256").update(s).digest("base64");

const walk = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));

export function checkDist(dist, { now = new Date(), today = now.toISOString().slice(0, 10), contact = securityContact() } = {}) {
  if (!existsSync(dist) || !walk(dist).length) return [`no build in ${dist}`];
  const f = [];
  const files = walk(dist).map((p) => relative(dist, p));
  const read = (p) => (existsSync(join(dist, p)) ? readFileSync(join(dist, p), "utf8") : (f.push(`missing ${p}`), ""));
  const headers = read("_headers");
  const styleHash = headers.match(/style-src 'sha256-([^']+)'/)?.[1];

  for (const [path, file] of [...Object.entries(PAGES), ["/404", "404.html"]]) {
    const html = read(file);
    if (html) f.push(...checkPage(path, html, { styleHash }));
  }
  const titles = Object.values(PAGES).map((p) => read(p).match(/<title>([\s\S]*?)<\/title>/)?.[1]);
  if (new Set(titles).size !== titles.length) f.push("page titles must be unique");
  f.push(...checkJsonLd(read("index.html")));
  f.push(...checkHeaders(headers, styleHash));
  f.push(...checkRedirects(read("_redirects")));
  f.push(...checkRobots(read("robots.txt")));
  f.push(...checkSitemap(read("sitemap.xml"), today));
  f.push(...checkSecurityTxt(read(".well-known/security.txt"), contact));
  f.push(...checkLlms(read("llms.txt")));
  // Old is the owner's to fix, so it only warns: the page says its month itself. No month is a broken page.
  const canary = canaryAge(read(PAGES["/privacy"]), now);
  if (canary === Infinity) f.push("privacy.html: the warrant canary names no month");
  else if (canary >= 2) console.warn("WARN privacy.html: the owner has to renew the warrant canary month (MAINTENANCE.md, Monthly)");
  for (const file of [...Object.values(PAGES), "404.html"])
    if (!read(file).includes(`href="mailto:${contact}?subject=%5BBRNR%20Security%5D"`)) f.push(`${file}: no "Report a vulnerability" mailto with the [BRNR Security] subject`);

  const js = files.filter((p) => /\.(m?js|cjs)$/.test(p) && p !== "sw.js");
  if (js.length) f.push(`JavaScript in the output: ${js.join(", ")}`);
  if (!files.includes("sw.js")) f.push("missing sw.js (removes the old app's service worker)");
  const fonts = files.filter((p) => p.endsWith(".woff2"));
  const fontBytes = fonts.reduce((n, p) => n + statSync(join(dist, p)).size, 0);
  if (fonts.length > 2 || fontBytes > FONTS_MAX) f.push(`fonts: ${fonts.length} files, ${fontBytes} B (≤ 2, ≤ ${FONTS_MAX})`);
  if (fonts.some((p) => !p.startsWith("fonts/"))) f.push("fonts must live under /fonts/ (immutable caching)");
  for (const p of files.filter((p) => /\.(png|jpe?g|webp|avif|gif|svg|ico)$/.test(p) && p !== "og-image.png"))
    if (statSync(join(dist, p)).size > IMAGE_MAX) f.push(`${p} is over ${IMAGE_MAX} B; only the OG image may be`);

  // Every same-site link resolves to a page, a file or a redirect.
  const targets = new Set([...Object.keys(PAGES), ...REDIRECTS.map(([from]) => from), ...files.map((p) => `/${p}`)]);
  for (const file of [...Object.values(PAGES), "404.html"]) {
    const html = read(file);
    for (const [, href] of html.matchAll(/href="(?:https:\/\/brnr\.ashwinsathian\.com)?(\/[^"#?]*)/g)) if (!targets.has(href)) f.push(`${file}: link to ${href} goes nowhere`);
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) if (!html.includes(`id="${id}"`)) f.push(`${file}: #${id} goes nowhere`);
  }
  return f;
}

const freePort = () =>
  new Promise((ok) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

/** `wrangler dev` on the built site, served as production serves it (assets only, _headers, _redirects). */
export async function serveSite(siteDir, port, wrangler = WRANGLER) {
  port ??= await freePort();
  const proc = spawn("npx", ["-y", wrangler, "dev", "--port", String(port), "--ip", "127.0.0.1", "--inspector-port", String(await freePort()), "--log-level", "warn"], {
    cwd: siteDir,
    stdio: "ignore",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  const base = `http://127.0.0.1:${port}`;
  const up = () => fetch(base).then((r) => r.ok, () => false);
  for (let i = 0; i < 600 && !(await up()); i++) await new Promise((r) => setTimeout(r, 100));
  if (!(await up())) {
    proc.kill();
    throw new Error("wrangler dev didn't start in 60 s");
  }
  return { base, stop: () => proc.kill() };
}

async function lighthouse(siteDir) {
  const fails = [];
  const tmp = mkdtempSync(join(tmpdir(), "brnr-site-lh-"));
  const { base, stop } = await serveSite(siteDir);
  try {
    const run = (route, json) =>
      execFileSync("npx", ["-y", LIGHTHOUSE, base + route, "--quiet", "--chrome-flags=--headless=new", "--output=json", `--output-path=${json}`, "--only-categories=performance,accessibility,best-practices,seo"], { stdio: "pipe" });
    run("/", join(tmp, "warmup.json"));
    for (const route of Object.keys(PAGES)) {
      // Up to 3 runs a route, keeping each category's best (Lighthouse CI's "optimistic"), as web-gates does.
      const best = Object.fromEntries(Object.keys(LH_MIN).map((k) => [k, 0]));
      let cls = Infinity;
      for (let i = 0; i < 3 && (Object.entries(LH_MIN).some(([k, min]) => best[k] < min) || cls > 0); i++) {
        const json = join(tmp, `lh-${i}.json`);
        run(route, json);
        const lhr = JSON.parse(readFileSync(json, "utf8"));
        for (const k of Object.keys(LH_MIN)) best[k] = Math.max(best[k], Math.round(lhr.categories[k].score * 100));
        cls = Math.min(cls, lhr.audits["cumulative-layout-shift"].numericValue);
        const failed = Object.values(lhr.audits).filter((a) => a.score !== null && a.score < 1 && a.scoreDisplayMode === "binary").map((a) => a.id);
        if (failed.length) console.log(`lh ${route} run ${i + 1} failed audits: ${failed.join(", ")}`);
      }
      console.log(`lh ${route.padEnd(10)} ${Object.entries(best).map(([k, v]) => `${k} ${v}`).join(", ")}, CLS ${cls}`);
      for (const [k, min] of Object.entries(LH_MIN)) if (best[k] < min) fails.push(`${route} ${k} ${best[k]} < ${min}`);
      if (cls > 0) fails.push(`${route} CLS ${cls} > 0`);
    }
  } finally {
    stop();
    rmSync(tmp, { recursive: true, force: true });
  }
  return fails;
}

if (import.meta.main) {
  const siteDir = resolve(import.meta.dirname, "../brnr-site");
  const lh = process.argv.includes("--lighthouse");
  const fails = lh ? await lighthouse(siteDir) : checkDist(join(siteDir, "dist"));
  for (const f of fails) console.error(`FAIL ${f}`);
  if (!fails.length) console.log(lh ? "site lighthouse: pass" : "site gates: pass");
  process.exit(fails.length ? 1 : 0);
}
