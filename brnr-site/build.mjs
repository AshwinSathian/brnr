#!/usr/bin/env node
// Builds BRNR's brand site into dist/ (docs/plans/brand-site/SPEC.md). No framework and no
// dependency: four pages from src/pages, one stylesheet inlined into each with its hash in the
// CSP, two self-hosted fonts, and the plumbing files. The Ash & Ember tokens are copied from
// brnr-web/src/index.css so the site and the app share one source.
// Usage: node build.mjs   Then `npx -y wrangler@4.171.0 dev` serves dist/ as production does.
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { cspFor, CHAT, SITE, securityContact } from "../scripts/site-gates.mjs";

const here = import.meta.dirname;
const root = resolve(here, "..");
const dist = join(here, "dist");
const now = new Date();
const today = now.toISOString().slice(0, 10);
const contact = securityContact(root);

// Fallback faces sized to the real ones, so swapping fonts moves nothing (brnr-site/README.md).
const FALLBACK = {
  DISPLAY_ADJUST: "91.65%", DISPLAY_ASCENT: "101.47%", DISPLAY_DESCENT: "29.46%",
  BODY_ADJUST: "101.2%", BODY_ASCENT: "93.88%", BODY_DESCENT: "24.7%",
};

const hash8 = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 8);
const sha256 = (s) => createHash("sha256").update(s).digest("base64");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "fonts"), { recursive: true });
cpSync(join(here, "public"), dist, { recursive: true });

// Fonts: the app's display file and Figtree's latin file, named by content for immutable caching.
const require = createRequire(join(root, "brnr-web/package.json"));
const fonts = {
  DISPLAY: ["bricolage-display-700", join(root, "brnr-web/src/assets/fonts/bricolage-grotesque-display-700.woff2")],
  BODY: ["figtree-latin", require.resolve("@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2")],
};
const fontFile = {};
for (const [key, [name, src]] of Object.entries(fonts)) {
  const buf = readFileSync(src);
  fontFile[key] = `${name}.${hash8(buf)}.woff2`;
  writeFileSync(join(dist, "fonts", fontFile[key]), buf);
}

// CSS: the app's token block, then the site's rules; comments and runs of space dropped.
const appCss = readFileSync(join(root, "brnr-web/src/index.css"), "utf8");
const start = appCss.indexOf("/* ── Ash & Ember v3 tokens");
const end = appCss.indexOf("/* ── Reset");
if (start < 0 || end < start) throw new Error("brnr-web/src/index.css: token block markers not found");
let siteCss = readFileSync(join(here, "src/site.css"), "utf8");
for (const [k, v] of Object.entries({ ...FALLBACK, DISPLAY: fontFile.DISPLAY, BODY: fontFile.BODY })) siteCss = siteCss.replaceAll(`__${k}__`, v);
if (/__[A-Z_]+__/.test(siteCss)) throw new Error(`site.css: unfilled ${siteCss.match(/__[A-Z_]+__/)[0]}`);
const css = (appCss.slice(start, end) + siteCss)
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\s+/g, " ")
  .replace(/\s*([{};,>])\s*/g, "$1")
  .replace(/;}/g, "}")
  .trim();
const styleHash = sha256(css);

const rules = JSON.stringify({ prefetch: [{ urls: [`${CHAT}/`], eagerness: "moderate" }] });
const year = now.getUTCFullYear();
const mailtoReport = `mailto:${contact}?subject=%5BBRNR%20Security%5D`;

const nav = (path) => {
  const link = (href, text) => `<li><a href="${href}"${href === path ? ' aria-current="page"' : ""}>${text}</a></li>`;
  return `<header class="site-head band"><div class="wrap">
<a class="wordmark" href="/" translate="no"${path === "/" ? ' aria-current="page"' : ""}>BRNR</a>
<nav class="site-nav" aria-label="Site"><ul>${link("/security", "Security")}${link("/privacy", "Privacy")}<li><a class="nav-start" href="${CHAT}/">Start a chat</a></li></ul></nav>
</div></header>`;
};

const footer = `<footer class="site-foot band"><div class="wrap">
<nav aria-label="Footer"><ul><li><a href="/privacy">Privacy</a></li><li><a href="/security">Security</a></li><li><a href="${mailtoReport}">Report a vulnerability</a></li><li><a href="https://github.com/AshwinSathian/brnr">Source code</a></li></ul></nav>
<p class="meta">Made by Ashwin Sathian, ${year}.</p>
</div></footer>`;

/** The home page's questions, as visible text, for FAQPage. */
function questions(body) {
  const text = (h) => h.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  return [...body.matchAll(/<details[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)].map(([, q, a]) => ({
    "@type": "Question",
    name: text(q),
    acceptedAnswer: { "@type": "Answer", text: text(a) },
  }));
}

function jsonLd(body) {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", name: "BRNR", url: `${SITE}/`, inLanguage: "en" },
      {
        "@type": "WebApplication",
        name: "BRNR",
        url: `${CHAT}/`,
        description: "A private, end-to-end encrypted chat for two that runs in the browser. One link joins one person, and the server deletes encrypted messages within 24 hours.",
        applicationCategory: "CommunicationApplication",
        operatingSystem: "Any modern web browser",
        isAccessibleForFree: true,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        author: { "@type": "Person", name: "Ashwin Sathian" },
      },
      { "@type": "FAQPage", mainEntity: questions(body) },
    ],
  }).replace(/</g, "\\u003c");
}

function render(file) {
  const raw = readFileSync(join(here, "src/pages", file), "utf8");
  const m = raw.match(/^<!--(\{[\s\S]*?\})-->\n/);
  if (!m) throw new Error(`${file}: no meta comment`);
  const meta = JSON.parse(m[1]);
  const body = raw.slice(m[0].length).replaceAll("{{CHAT}}", CHAT).replaceAll("{{CONTACT}}", contact);
  if (/\{\{[A-Z]+\}\}/.test(body)) throw new Error(`${file}: unfilled placeholder`);
  const name = basename(file, ".html");
  const path = name === "index" ? "/" : name === "404" ? null : `/${name}`;
  const url = path && (path === "/" ? `${SITE}/` : `${SITE}${path}`);
  const head = [
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${meta.title}</title>`,
    `<meta name="description" content="${esc(meta.description)}">`,
    path ? `<link rel="canonical" href="${url}">` : `<meta name="robots" content="noindex">`,
    `<meta name="color-scheme" content="light dark">`,
    // Every page opens on the charcoal band, so the browser chrome is charcoal in both schemes.
    `<meta name="theme-color" content="#0e0c0a">`,
    ...(path
      ? [
          `<meta property="og:type" content="website">`,
          `<meta property="og:site_name" content="BRNR">`,
          `<meta property="og:title" content="${esc(meta.ogTitle ?? meta.title)}">`,
          `<meta property="og:description" content="${esc(meta.description)}">`,
          `<meta property="og:url" content="${url}">`,
          `<meta property="og:image" content="${SITE}/og-image.png">`,
          `<meta property="og:image:width" content="1200">`,
          `<meta property="og:image:height" content="630">`,
          `<meta property="og:image:alt" content="BRNR: a private chat for two that burns out within a day.">`,
          `<meta name="twitter:card" content="summary_large_image">`,
        ]
      : []),
    `<link rel="icon" href="/favicon.svg" type="image/svg+xml">`,
    // Both faces preload: the fallbacks are sized for regular weight, so a late body face still
    // moved bold inline text such as <code> (CLS 0.0001 on /security in about 1 run in 4).
    `<link rel="preload" href="/fonts/${fontFile.DISPLAY}" as="font" type="font/woff2" crossorigin>`,
    `<link rel="preload" href="/fonts/${fontFile.BODY}" as="font" type="font/woff2" crossorigin>`,
    `<style>${css}</style>`,
    `<script type="speculationrules">${rules}</script>`,
    ...(path === "/" ? [`<script type="application/ld+json">${jsonLd(body)}</script>`] : []),
  ];
  const html = `<!doctype html>
<html lang="en">
<head>
${head.join("\n")}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${nav(path)}
<main id="main">
${body.trim()}
</main>
${footer}
</body>
</html>
`;
  writeFileSync(join(dist, file === "index.html" ? "index.html" : file), html);
}

for (const file of readdirSync(join(here, "src/pages"))) render(file);

// Headers for every response (SPEC.md, Headers on the site). Every response is no-cache and
// no-transform (no-transform stops Cloudflare's JavaScript Detections injecting a script into the
// HTML, 404s included). Rules that both match a path join their values with a comma, so /fonts/*
// detaches Cache-Control before setting its own.
writeFileSync(
  join(dist, "_headers"),
  `/*
  Content-Security-Policy: ${cspFor(styleHash)}
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin
  Permissions-Policy: accelerometer=(), autoplay=(), browsing-topics=(), camera=(), clipboard-read=(), clipboard-write=(), display-capture=(), encrypted-media=(), fullscreen=(), geolocation=(), gyroscope=(), hid=(), idle-detection=(), magnetometer=(), microphone=(), midi=(), payment=(), picture-in-picture=(), publickey-credentials-get=(), screen-wake-lock=(), serial=(), usb=(), xr-spatial-tracking=()
  Cache-Control: no-cache, no-transform

/fonts/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
`,
);

writeFileSync(
  join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${["/", "/security", "/privacy"].map((p) => `  <url><loc>${p === "/" ? `${SITE}/` : `${SITE}${p}`}</loc><lastmod>${today}</lastmod></url>`).join("\n")}
</urlset>
`,
);

// RFC 9116. Expires a year from the build, so every deploy renews it.
const expires = new Date(now);
expires.setUTCFullYear(expires.getUTCFullYear() + 1);
expires.setUTCDate(expires.getUTCDate() - 1);
mkdirSync(join(dist, ".well-known"), { recursive: true });
writeFileSync(
  join(dist, ".well-known/security.txt"),
  `Contact: mailto:${contact}
Expires: ${expires.toISOString().slice(0, 10)}T00:00:00.000Z
Preferred-Languages: en
Canonical: ${SITE}/.well-known/security.txt
Policy: ${SITE}/security#report
`,
);

console.log(`built ${dist}: css ${css.length} B, style hash ${styleHash}`);
