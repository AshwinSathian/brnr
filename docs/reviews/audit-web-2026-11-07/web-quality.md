# BRNR web: live web quality re-audit (2026-11-07)

Scope: https://brnr.ashwinsathian.com (edge) and http://127.0.0.1:4174 (origin, same release). Live build `20261107T014427-7655987` (`brnr-web/dist` → `releases/20261107T014427-7655987`; the HTML from the edge is byte-identical to `dist/index.html`). Repo `main` @ e14a4c3. Lighthouse 13.6.0 CLI with headless Chrome, default mobile (Moto G Power, slow 4G sim) and `--preset=desktop`. Raw reports are in `scratchpad/audit-z/lh/*.report.{html,json}`. I also used `curl -sI`/GET and Playwright with CDP (`Audits.issueAdded`, console, failed requests). Read-only: no builds, no edits outside this file.

## Lighthouse scores

| Page | Form | Perf | A11y | BP | SEO | Agentic | FCP | LCP | TBT | CLS | vs 2026-11-06 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `/` | mobile (edge) | 100 | 100 | 96 | 100 | 67 | 0.8 s | 0.8 s | 0 ms | 0 | Perf 96→100, BP 92→96, SEO 91→100, LCP 2.7→0.8 s |
| `/` | desktop (edge) | 100 | 100 | 96 | 100 | 67 | 0.2 s | 0.2 s | 0 ms | 0.001 | BP 92→96, SEO 91→100, LCP 0.6→0.2 s |
| `/` | mobile (origin) | 100 | 100 | 96 | 100 | 67 | 0.8 s | 0.8 s | 0 ms | 0 | (new) |
| `/start` | mobile (edge) | 100 | 100 | 96 | 58 | 67 | 0.8 s | 0.8 s | 0 ms | 0 | Perf 97→100, BP 92→96, SEO 91→58 (noindex by design, see ZWQ-8) |
| `/start` | desktop (edge) | 100 | 100 | 96 | 58 | 67 | 0.2 s | 0.2 s | 0 ms | 0.001 | BP 92→96, SEO 91→58 |
| `/start` | mobile (origin) | 100 | 100 | 96 | 66 | 67 | 0.8 s | 0.8 s | 0 ms | 0 | (new; no `canonical` fail on origin because the host differs) |
| `/privacy` | mobile (edge) | 100 | 100 | 96 | 100 | 67 | 0.8 s | 0.8 s | 0 ms | **0.033** | Perf 99→100, BP 92→96, SEO 91→100, CLS 0.001→0.033 |
| `/privacy` | desktop (edge) | 100 | 100 | 96 | 100 | 67 | 0.3 s | 0.3 s | 0 ms | 0 | BP 92→96, SEO 91→100 |
| `/privacy` | mobile (origin) | 100 | 100 | 96 | 100 | 67 | 0.8 s | 0.8 s | 0 ms | 0.033 | (new) |
| `/c#wxt3d8mykd1q` | mobile (edge) | 100 | 100 | 96 | 63 | 67 | 0.8 s | 0.8 s | 0 ms | 0.001 | not run before (`noindex` by design) |
| `/c#wxt3d8mykd1q` | desktop (edge) | 100 | 100 | 96 | 63 | 67 | 0.2 s | 0.2 s | 0 ms | 0.001 | not run before |
| `/c#wxt3d8mykd1q` | mobile (origin) | 100 | 100 | 96 | 63 | 67 | 0.8 s | 0.8 s | 0 ms | 0.001 | not run before |

These are lab numbers only; there is no CrUX data for this origin. Edge and origin score the same. The only edge-only failure is `cache-insight` (93 KiB, ZWQ-2). Failing audits on every run:
- `inspector-issues`, a CSP eval violation (ZWQ-1). This is the whole BP 96.
- `unused-javascript` at 118 KiB (ZWQ-6).
- `render-blocking-insight`: one 8 KB CSS file, 0 ms estimated savings.
- `network-dependency-tree-insight`: 0 ms savings.
- `ard-schema` (Agentic).

`errors-in-console` passes everywhere now. The mobile LCP breakdown on `/`: TTFB 41 ms, element render delay 114 ms (last time: 348 ms, with an API round trip in front). The landing page now makes no `/v1` call.

Things that are now good: HTTP/2 + h3 advertised, brotli/gzip; and on the HTML these headers: HSTS 1 y, strict CSP, COOP `same-origin`, `nosniff`, `no-referrer`, DENY framing, Permissions-Policy. Also:
- `/assets/*` → `public, max-age=31536000, immutable` (fresh edge entries).
- Missing assets → 404.
- `robots.txt` is real text.
- `/serve.json` is gone (404).
- OG/Twitter card with a 1200×630 `og-image.png`.
- Per-route `<title>` and canonical.
- Preflight `access-control-max-age: 600`.
- Precache is 780 KB on disk across 18 entries, fonts woff2 only.
- Manifest has `id`, `launch_handler`, `handle_links`, and screenshots whose declared sizes match their pixels.
- No Cloudflare Insights beacon request and no console error on any run.

## Findings

### ZWQ-1 — Medium — Zod's JIT probe causes the CSP "Issues" entry (BP 96 on every page)
- Evidence: I captured `Audits.issueAdded` with Playwright + CDP (`scratchpad/audit-z/scripts/issues.cjs`). It gives the same result on edge `/`, edge `/c#…` and origin `/privacy`:
  `{"code":"ContentSecurityPolicyIssue","violatedDirective":"script-src","contentSecurityPolicyViolationType":"kEvalViolation","sourceCodeLocation":{"url":".../assets/crypto-BP5Pb5tY.js","columnNumber":52900}}`.
  Column 52900 is Zod 4's `allowsEval` probe: ``if(Gi.jitless||…navigator.userAgent.includes(`Cloudflare`))return!1;try{return Function(``),!0}catch{return!1}``. Zod 4.6.6 is a nested dependency of `brnr-e2ee` (`node_modules/brnr-e2ee/node_modules/zod`). `script-src 'self'` (correctly) blocks `Function("")`. Zod catches the error and falls back to the interpreted parser, but Chrome still logs an Issue. Lighthouse's `inspector-issues` reports it with no sub-items, which is why last time's report couldn't name it. Nothing breaks.
- Verified fix: with `page.addInitScript(() => { globalThis.__zod_globalConfig = { jitless: true } })` the same run logs **0 issues** (`issues2.cjs`, `JITLESS=1`).
- Impact: −4 Best Practices on every page. It also adds noise to the Issues panel and to any future CSP `report-to`, where a real violation would be hidden among these.
- Fix (pick one):
  - (a) Preferred: in `brnr-e2ee`, call `z.config({ jitless: true })` at module top level, before any schema parses. The library already knows it runs under strict CSP.
  - (b) A one-liner at the top of `brnr-web/src/main.tsx`: `Object.assign(((globalThis as any).__zod_globalConfig ??= {}), { jitless: true });`. Zod keeps its config on `globalThis.__zod_globalConfig` (shared across copies) and probes lazily on the first object parse, so this works even though the web app has no direct `zod` dependency.

  Don't loosen the CSP with `'unsafe-eval'`. Re-run Lighthouse afterwards and expect BP 100.
- Effort: S

### ZWQ-2 — Medium — owner — Edge copies stored before Phase H still serve `max-age=14400` for hashed assets, and revalidation never refreshes them
- Evidence: I sent one GET per file in `dist/assets` from the edge with `Accept-Encoding: gzip, deflate, br, zstd`. Seven files answer `cache-control: max-age=14400` with `cf-cache-status: HIT/REVALIDATED`: `jetbrains-mono-latin-500` woff2 + woff, `plus-jakarta-sans-latin-400` woff2 + woff, the 600 and 800 woff, and `router-CvieeGv1.js`. Every other file answers MISS → `public, max-age=31536000, immutable`. Lighthouse `cache-insight` (edge only, 93 KiB) also listed `react-*.js`, `socketio-*.js`, the latin-600/800 woff2 and `workbox-window` at 14400 on its PoP.

  These are content-hashed files that existed before Phase H. The origin's `304 Not Modified` carries no `Cache-Control`: `curl -H 'If-None-Match: …' 127.0.0.1:4174/assets/plus-jakarta-sans-latin-400-normal-Dhut76fR.woff2` returns a bare 304, because `serve` doesn't apply `serve.json` headers to 304s. So when the edge revalidates its old entry, it keeps the stored header set (no origin `Cache-Control` → the zone's 4 h Browser TTL), and those entries never pick up `immutable`.
- Impact: this is the residue of WQ-3. Browsers without the SW (iOS eviction, private windows, first visit) revalidate these fonts and the router chunk every 4 h. Each revalidation is a Worker invocation against the free quota. It also hides whether WQ-3 is really fixed.
- Fix:
  - **Owner:** Cloudflare → Caching → Purge Everything (or purge prefix `brnr.ashwinsathian.com/assets/`) once. New entries are stored with `immutable`.
  - Optionally, in code: have the fallback Worker or a Cache Rule set the `assets/*` browser TTL to "respect origin". Or answer conditional requests for `/assets/*` with 200 (hashed files never change), so a 304 can't lose the header.
- Verify: re-run the loop above and expect every row to be `immutable`.
- Effort: S (owner)

### ZWQ-3 — Medium — iOS standalone status bar unreadable in light mode (WQ-9, still open)
- Evidence: `brnr-web/index.html:26` still has `apple-mobile-web-app-status-bar-style="black-translucent"`, which gives white status-bar glyphs drawn over content. The light background is `#faf5f2` (inline style) and `#root` pads `env(safe-area-inset-top)`, so in light mode the status strip is near-white under white glyphs. The plan carries this as the owner's iPhone check (`PLAN-web-audit-2026-11.md:36`). It has not been done, and the code has not changed.
- Impact: installed iOS PWA in light mode: clock and battery are invisible.
- Fix: `content="default"`, or keep `black-translucent` and paint a dark strip in the safe-area inset. Confirm on a device (owner).
- Effort: S

### ZWQ-4 — Low — owner — Browser Cache TTL still rewrites `no-cache` to `max-age=14400` (`sw.js`, `sw-notify.js`, `robots.txt`, 404s), but the effect is smaller than WQ-1 claimed
- Evidence: `curl -sI "https://brnr.ashwinsathian.com/sw.js?r=$RANDOM"` → `cf-cache-status: MISS`, `cache-control: max-age=14400`. Origin sends `Cache-Control: no-cache`. The same happens for `/sw-notify.js` and `/robots.txt`, and for 404s without a header (`/registerSW.js`, `/favicon.ico`). Repeat `/sw.js` requests are `REVALIDATED`, so the edge itself always checks origin. The 4 h applies only to browser caches.
- Re-scoping: registration goes through `new Workbox('/sw.js', {scope:'/', type:'classic'})` (`assets/virtual_pwa-register-*.js`) with no `updateViaCache`, so the default `'imports'` applies. Update checks for the **top-level `sw.js` bypass the HTTP cache**, which means a new deploy is detected on the next navigation or hourly `update()` despite the 4 h header. What's left: `importScripts('/sw-notify.js')` *does* go through the HTTP cache. A newly installed SW can therefore run a cached `sw-notify.js` up to 4 h old. Today that's only the notification-click handler. `robots.txt` lags by up to 4 h.
- Fix (owner, already in the plan): Caching → Configuration → Browser Cache TTL → **Respect Existing Headers**. Verify with `curl -sI …/sw-notify.js | grep -i cache-control` → `no-cache`. A code-only alternative is to give `sw-notify.js` a hashed name, so the plugin emits the import with the hash.
- Effort: S (owner)

### ZWQ-5 — Low — 404s under `/assets/` are cached for a year at the edge
- Evidence: `/assets/missing-zz1.js` → `404 text/html`, `cache-control: public, max-age=31536000, immutable`. On the second request: `cf-cache-status: HIT`. `serve.json`'s `assets/**` header rule applies by path whatever the status code.
- Impact: a hashed URL that 404s once stays 404 at that PoP (and in that browser) for a year. One way this happens: a precache fetch that reaches origin mid-swap, or a restart window. If that URL later exists, the release is broken there until a purge. Unlikely with the atomic `current` symlink, but costly if it happens.
- Fix: in the fallback Worker passthrough, set `cache-control: no-store` on responses with `status >= 400`, or add a Cloudflare Cache Rule giving 404 a short TTL.
- Effort: S

### ZWQ-6 — Low — `/privacy` CLS 0.033 from font swap; fonts not preloaded
- Evidence: Lighthouse `layout-shifts` on `/privacy` (mobile, edge and origin): one shift of 0.033 on `main.doc-page section`, caused by "Web font loaded" (`plus-jakarta-sans-latin-800` and `-600` woff2). `index.html` has no `<link rel="preload" as="font">`, though the plan's chunk task said "preload the two used weights" (`PLAN-web-audit-2026-11.md:47`). Fonts are discovered only after the CSS loads (the critical chain is HTML → CSS → woff2).
- Impact: well inside "good" (< 0.1), but it's the only page with a measurable shift, and it came back after being ≈0.
- Fix: preload `latin-800` and `latin-400` woff2 (`crossorigin`), using a small Vite `transformIndexHtml` hook or `?url` imports so the hashed names are injected. Or add a fallback `@font-face` with `size-adjust`/`ascent-override` so the swap doesn't reflow.
- Effort: S

### ZWQ-7 — Low — 118 KiB unused JS on `/`; crypto + socket.io still modulepreloaded on every route; main chunk above the plan's limit
- Evidence: `unused-javascript`:
  - `crypto-*.js`: 44.6 of 59.1 KiB unused (76 %)
  - `index-*.js`: 39.7 of 48.4 KiB unused (82 %)
  - `react-*.js`: 36.3 of 67.8 KiB unused

  `index.html` modulepreloads `crypto-BP5Pb5tY.js` (180 KB raw) and `socketio-*.js` on `/` and `/privacy`. The cause is that `App.tsx:6` imports `sweepEndedChats` from `./crypto/e2ee`, `StartPage.tsx:11` imports `ensureSeat/getSeat/listSeats` from it, and all pages are imported eagerly (`App.tsx:7-10`). `index-B5i-Vm9s.js` is 157,831 B. The plan's acceptance criterion was ≤ 130 kB (`PLAN-web-audit-2026-11.md:47`). The phase log recorded 114 kB at Phase H, so the chunk has grown since.
- Impact: none at today's scores (Perf 100, TBT 0). It's a first-visit cost on slow phones, and every release re-downloads it.
- Fix: `React.lazy` `ChatPage`/`JoinPage`. Move the seat store (`listSeats`, `getSeat`) out of the crypto module so Start doesn't pull `brnr-e2ee`. Run `sweepEndedChats` through a dynamic `import()` on idle.
- Effort: M

### ZWQ-8 — Low — `/start` sends both `noindex` and a canonical to `/`
- Evidence: `StartPage.tsx:95-96` renders `<link rel="canonical" href="https://brnr.ashwinsathian.com/">` on both routes plus `noindex` on `/start`. Lighthouse fails `canonical` on the edge ("points to the domain's root") as well as `is-crawlable`, so SEO is 58.
- Impact: mixed signals. Google advises against combining `noindex` with `rel=canonical`. No real-world harm, since `/start` isn't linked for crawlers, but it's the only page with a non-by-design SEO failure.
- Fix: on `/start`, render the canonical only (it is the same page as `/`) and drop `noindex`. Or keep `noindex` and drop the canonical there. `/c` and `/chat` at 63 are by design.
- Effort: S

### ZWQ-9 — Low — Install icons still unoptimised; design sources still public
- Evidence: `dist/icons/icon-512.png` is 166,677 B and `icon-maskable-512.png` is 162,742 B, unchanged since 2026-11-06. `icon-source.svg` and `icon-source-maskable.svg` are still shipped. Phase H took them out of the precache, but the plan task said "compress icons (oxipng or 256-colour) and exclude `icon-source*.svg`".
- Impact: about 330 KB downloaded by the OS on install, and two needless public files.
- Fix: `oxipng -o max` / `pngquant` (a flat 512 icon should come out around 20–40 KB). Move the `*source*.svg` files out of `public/`.
- Effort: S

### ZWQ-10 — Low — owner — Cloudflare NEL / Report-To on every response
- Evidence: HTML responses carry `report-to: {"group":"cf-nel",…"url":"https://a.nel.cloudflare.com/report/v4?…"}` and `nel: {"success_fraction":0.0,"max_age":604800}`. The origin doesn't send these; Cloudflare adds them.
- Impact: browsers send network-failure reports (URL without fragment, client IP, error type) to Cloudflare for 7 days. It isn't analytics and the Privacy page does name Cloudflare as the transport, but a privacy product may want it off.
- Fix (owner, optional): Cloudflare dashboard → Network → turn off Network Error Logging (if the plan offers it), or strip `nel`/`report-to` in the fallback Worker.
- Effort: S

### ZWQ-11 — Info
- No `sitemap.xml` (404) and no `Sitemap:` line in robots. That's acceptable with two indexable pages. If wanted, add a two-URL sitemap.
- `.woff` fallbacks are still emitted and listed after woff2 in the CSS. They're never downloaded on the browser floor and aren't precached, so they're harmless.
- The edge drops the origin's strong `ETag` on compressed HTML, so `no-cache` HTML is re-fetched in full (2.3 KB). It's moot under the SW (navigation fallback).
- `ard-schema` (Agentic 67) and `llms-txt` (n/a) can be ignored for an app with two public pages.

## Status of 2026-11-06 findings

| ID | Was | Now | Evidence |
|---|---|---|---|
| WQ-1 | High: edge-cached stale `sw.js` | **Fixed in code; residue → ZWQ-4 (Low, owner)** | Origin `no-cache`, edge `REVALIDATED` on every hit. The 4 h browser TTL doesn't affect top-level SW update checks (`updateViaCache: 'imports'`); only `sw-notify.js` remains |
| WQ-2 | High: SPA fallback returns HTML for missing files | **Fixed** | `/assets/missing.js`, `/registerSW.js`, `/favicon.ico` → 404; `robots.txt` `text/plain` (new 404 caching nit: ZWQ-5) |
| WQ-3 | Medium: 4 h TTL on hashed assets | **Fixed for new entries; old edge entries → ZWQ-2 (owner purge)** | MISS → `immutable`; 7 pre-Phase-H entries still 14400 |
| WQ-4 | Medium: API round trip before render | **Fixed** | No `/v1` request on `/`; LCP 2.7 → 0.8 s mobile; `access-control-max-age: 600` |
| WQ-5 | Medium: CF analytics beacon blocked by CSP | **Not observed** | No `cloudflareinsights` request in any of the 12 runs; edge HTML byte-identical to `dist`; `errors-in-console` passes. The plan's owner checkbox is still unticked, so confirm the dashboard toggle is off rather than merely not firing |
| WQ-6 | Medium: reload before new SW controls | **Fixed** | `src/lib/swUpdate.ts`: `updateSW(true)` + `controllerchange` reload + 6 s fallback |
| WQ-7 | Medium: no rich preview | **Fixed** | `og:image` 1200×630 (31 KB), `og:url`, `og:site_name`, `twitter:card=summary_large_image`, alt |
| WQ-8 | Medium: no robots.txt / noindex | **Fixed** | `robots.txt` `Allow: /`; `noindex` on `/c`, `/chat`, `/start` (canonical nit: ZWQ-8) |
| WQ-9 | Medium: iOS status bar in light mode | **Open → ZWQ-3** | `index.html:26` unchanged; owner device check pending |
| WQ-10 | Low: unused JS, crypto preloaded | **Partly fixed → ZWQ-7** | Crypto chunk split correctly, but still preloaded on every route; main chunk 158 kB (> 130 kB AC) |
| WQ-11 | Low: inlined cyrillic fonts, woff precached | **Fixed** | Latin-only subsets, CSS 33.9 KB raw / 8.4 KB transferred, no `data:font`, woff not precached (no preload: ZWQ-6) |
| WQ-12 | Low: 1.3 MB precache, unoptimised icons | **Partly fixed → ZWQ-9** | Precache 780 KB on disk; icons uncompressed and sources still public |
| WQ-13 | Low: manifest | **Fixed** (single dark colour kept by decision) | Screenshots, precached, `launch_handler`, `handle_links`, `id` |
| WQ-14 | Low: no per-route title | **Fixed** | React 19 `<title>` per route |
| WQ-15 | Info: deploy artefacts public | **Fixed** | `/serve.json` 404; `_redirects`/`wrangler.toml` deleted |

## Owner-only steps (from this audit)
1. Purge the Cloudflare cache for `brnr.ashwinsathian.com/assets/` (or Purge Everything) once (ZWQ-2).
2. Browser Cache TTL → Respect Existing Headers (ZWQ-4; already in the plan).
3. Confirm Web Analytics automatic injection is off (WQ-5; it isn't firing, but the checkbox is open).
4. iPhone check of the light-mode status bar (ZWQ-3).
5. Optional: turn off NEL (ZWQ-10).

## Suggested order
1. ZWQ-1, a one-line `jitless` change in `brnr-e2ee` (or `main.tsx`), gives BP 100 on every page.
2. ZWQ-2 and ZWQ-4: two dashboard actions, then re-curl the asset loop.
3. ZWQ-3 (status bar), then ZWQ-6 + ZWQ-8 (small head/meta changes), then ZWQ-5, ZWQ-7, ZWQ-9.

Verification still needed: Lighthouse BP after ZWQ-1; an edge asset sweep after the purge; real-device iOS standalone; field CWV (no CrUX yet).
