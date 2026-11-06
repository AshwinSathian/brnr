# BRNR web — live web quality audit (2026-11-06)

Scope: https://brnr.ashwinsathian.com (live, `dist/index.html` byte-identical to live HTML). Lighthouse 13.6.0 CLI, headless Chrome, default mobile (Moto G Power, slow 4G sim) and `--preset=desktop`. Raw reports: `scratchpad/audit/lh/*.report.{html,json}`. Headers via `curl -sI`/GET. Read-only; no builds, no edits.

## Lighthouse scores

| Page | Form | Perf | A11y | Best Pr. | SEO | Agentic | FCP | LCP | TBT | CLS |
|---|---|---|---|---|---|---|---|---|---|---|
| `/` | mobile | 96 | 100 | 92 | 91 | 50 | 1.6 s | **2.7 s** | 0 ms | 0.001 |
| `/` | desktop | 100 | 100 | 92 | 91 | 50 | 0.5 s | 0.6 s | 0 ms | 0 |
| `/start` | mobile | 97 | 100 | 92 | 91 | 50 | 1.6 s | 2.5 s | 0 ms | 0.001 |
| `/start` | desktop | 100 | 100 | 92 | 91 | 50 | 0.5 s | 0.5 s | 0 ms | 0 |
| `/privacy` | mobile | 99 | 100 | 92 | 91 | 50 | 1.6 s | 1.6 s | 0 ms | 0.001 |
| `/privacy` | desktop | 100 | 100 | 92 | 91 | 50 | 0.5 s | 0.5 s | 0 ms | 0 |

Lab only (no CrUX data for this origin). Common failing audits on all pages: `errors-in-console` + `inspector-issues` (CSP-blocked Cloudflare beacon), `robots-txt` (46 errors: it's HTML), `cache-insight` (170 KiB, 4 h TTL), `unused-javascript` (~105 KiB), `render-blocking-insight` (CSS, 150 ms mobile), `llms-txt`/`ard-schema` (agentic, ignorable).

Transport is good: HTTP/2, `alt-svc: h3`, brotli on text (gzip fallback works), HSTS 1y, strict CSP, `nosniff`, `no-referrer`, DENY framing. TBT 0, CLS ≈0, `font-display: swap` on every face, no font-display insight failures.

## Findings

### WQ-1 — High — Cloudflare edge caches `sw.js` (and everything with a static extension) for hours; update path depends on a fresh `sw.js`
- Evidence: `curl -D - /sw.js` twice → `cf-cache-status: HIT`, `age: 77`, `cache-control: max-age=14400`. Origin (`serve`) sends no `Cache-Control`; Cloudflare applies its default edge TTL + 4 h browser TTL. HTML is `DYNAMIC` (not cached), so after a deploy a PoP serves new HTML with a stale `sw.js` until the edge TTL lapses or someone purges. No purge step exists anywhere in repo/scripts (`grep purge` = 0).
- Impact: the "New version ready" banner never fires and the `CLIENT_OUTDATED` recovery (`src/hooks/useChatSession.ts:154-167`: `update()` → `SKIP_WAITING`) fetches the stale script, finds no update, falls through to the 4 s reload under the old SW, then the `OUTDATED_RELOAD_GAP_MS` guard leaves the user stuck on the old client. For a protocol-versioned E2EE client that's a correctness issue, not just perf.
- Fix: in `public/serve.json` add per-source headers: `sw.js`, `index.html`, `manifest.json`, `/` → `Cache-Control: no-cache`; `assets/**` → `public, max-age=31536000, immutable`. Cloudflare honours origin `Cache-Control` (origin cache-control on by default), so this also fixes the edge. Belt-and-braces: the fallback Worker (`infra/fallback-worker/src/index.js:306`) could rewrite `cache-control` on the passthrough response by path, or add a Cache Rule "bypass" for `/sw.js`. Optionally purge on deploy.
- Effort: S

### WQ-2 — High — Missing files return `200 text/html` (SPA fallback catches *everything*), which poisons precache/chunk loads
- Evidence: `/assets/does-not-exist.js` → `200 text/html`; `/workbox-xyz.js` style paths, `/robots.txt`, `/favicon.ico`, `/registerSW.js` all `200 text/html` and Cloudflare caches them under their `.js/.txt/.ico` keys (`cf-cache-status: MISS` → cacheable, 4 h). `serve -s` (`ecosystem.config.cjs:15`) rewrites every miss to `index.html`.
- Impact: (a) Workbox precache only checks `response.ok`; a stale `sw.js` (WQ-1) whose manifest lists assets deleted by the next build will precache HTML as `assets/*.js` and the SW then serves broken scripts (with `nosniff`, MIME error → white screen) until the next SW version. (b) `robots.txt` is an HTML page (Lighthouse `robots-txt`: 46 errors). (c) `/favicon.ico` requests get HTML.
- Fix: limit the SPA rewrite to navigations. In `serve.json`: `"rewrites": [{ "source": "/((?!assets/|icons/|.*\\.[a-z0-9]+$).*)", "destination": "/index.html" }]` and drop `-s`, so `/assets/missing.js` 404s. Ship a real `public/robots.txt` (see WQ-8). Add a `favicon.ico` or accept 404.
- Effort: S

### WQ-3 — Medium — Hashed assets get only a 4 h browser TTL, no `immutable`
- Evidence: Lighthouse `cache-insight` "Est savings 170 KiB" on every page; `/assets/react-KPuNr9iS.js`, `crypto-*.js`, fonts → `cache-control: max-age=14400` (Cloudflare default, not origin).
- Impact: first-visit-only cost for SW-controlled users, but it's every visit for browsers where the SW is absent/evicted (iOS Safari evicts aggressively after 7 days idle; private windows), and each revalidation costs a Worker invocation against the shared 100k/day free quota (`wrangler.jsonc` comment).
- Fix: same `serve.json` rule as WQ-1 (`assets/**` → `max-age=31536000, immutable`).
- Effort: S (folded into WQ-1)

### WQ-4 — Medium — Every route, including `/` and `/privacy`, waits on an API round trip (CORS preflight + POST) before rendering anything but a spinner
- Evidence: `src/App.tsx:48-62` — `ensureAuth()` gates `<Routes>`; boot state shows only wordmark + spinner. Lighthouse mobile `/` network log: `OPTIONS /v1/auth/burner` (161→201 ms) then `POST` (201→234 ms) before LCP; LCP breakdown: TTFB 49 ms, **element render delay 348 ms**; LCP 2.7 s (just over the 2.5 s "good" line) vs `/privacy` 1.6 s. Preflight response has no `Access-Control-Max-Age` (`curl -X OPTIONS` → only allow-* headers), so every authed call re-preflights (Chrome caps at 5 s by default).
- Impact: LCP on mobile lands in "needs improvement"; landing and privacy pages are unusable when the API is down/offline (shows "Can't reach BRNR."); every landing-page visitor, crawler and link-preview bot mints a burner identity server-side.
- Fix: render `/`, `/privacy` (and `/start` until the user acts) without awaiting `ensureAuth`; mint the burner lazily on first action that needs it. On the API, add `Access-Control-Max-Age: 7200` to the CORS config.
- Effort: M (client), S (API header)

### WQ-5 — Medium — Cloudflare Web Analytics beacon is injected at the edge, blocked by CSP, and contradicts the privacy page
- Evidence: Lighthouse `errors-in-console` on all 6 runs: "Loading the script 'https://static.cloudflareinsights.com/beacon.min.js/…' violates … script-src 'self'". It's not in `dist/index.html`, so Cloudflare injects it (zone Web Analytics / RUM auto-inject). `src/pages/PrivacyPage.tsx:41`: "No third-party analytics, ad networks or tracking pixels."
- Impact: −8 Best Practices on every page, a console error per load, and an edge feature that tries to track users on a privacy product (CSP is currently the only thing stopping it).
- Fix: Cloudflare dashboard → Web Analytics / Speed → disable automatic injection (RUM) for `brnr.ashwinsathian.com`. No code change.
- Effort: S

### WQ-6 — Medium — SW update banner reloads before the new SW takes control
- Evidence: `src/App.tsx:103-108` posts `SKIP_WAITING` then calls `window.location.reload()` synchronously, without waiting for `controllerchange`. `src/main.tsx:20` discards `registerSW`'s returned `updateSW` function.
- Impact: the reload usually races activation and comes back under the old SW (old precached `index.html`); the banner reappears on next update check, so users click "Reload" and nothing changes. Also `registerType: "prompt"` (`vite.config.ts:11`) means users who dismiss it keep an old client indefinitely; only the CLIENT_OUTDATED path forces it.
- Fix: keep `const updateSW = registerSW({...})` and have the banner call `updateSW(true)` (vite-plugin-pwa waits for `controlling` then reloads). Same helper for `reloadIntoNewVersion` (which also misses the "installing, not yet waiting" state after `r.update()`; listen for `updatefound`/statechange or use workbox-window's `waiting` event). Consider auto-applying the update on the next navigation when no chat is open.
- Effort: S

### WQ-7 — Medium — Invite links have no rich preview (no `og:image`, `og:url`, Twitter card)
- Evidence: live `<head>` has `og:title`, `og:description`, `og:type` only. No `og:image`, `og:url`, `og:site_name`, `twitter:card`, `<link rel="canonical">`.
- Impact: the product's core action is pasting a `/c#…` link into another messenger; WhatsApp/iMessage/Slack/Telegram show a bare text card. (Fragment isn't sent, so previews will always be the generic one — that's fine and desirable.)
- Fix: add a 1200×630 `og-image.png` (static, ~30 KB), `og:image` (+ `:width/:height/:alt`), `og:url` = `https://brnr.ashwinsathian.com/`, `og:site_name`, `twitter:card=summary_large_image`, canonical. Fold into Phase 6 "sharing".
- Effort: S

### WQ-8 — Medium — No `robots.txt` / no noindex policy for app routes
- Evidence: `/robots.txt` → the HTML shell (Lighthouse `robots-txt` failed, SEO 91). No `meta robots`, no `X-Robots-Tag`.
- Impact: crawlers can index `/start`, `/chat`, `/c` (all render the same title/description, as soft duplicates) and each crawl triggers WQ-4's burner mint.
- Fix: `public/robots.txt`: `User-agent: *` / `Allow: /$` / `Allow: /privacy` / `Disallow: /start` / `Disallow: /c` / `Disallow: /chat`. Add `X-Robots-Tag: noindex` via `serve.json` for those paths (or a `<meta name="robots" content="noindex">` set from the route). Keep `/` and `/privacy` indexable.
- Effort: S

### WQ-9 — Medium — iOS standalone status bar is unreadable in light mode
- Evidence: `index.html:25` `apple-mobile-web-app-status-bar-style="black-translucent"` (white status-bar text, content drawn under it) while light theme background is `#FAF5F2` (`index.html:11`, inline style). `#root` pads `safe-area-inset-top`, so the status area shows the light background.
- Impact: installed iOS PWA in light mode: clock/battery are white on near-white.
- Fix: use `content="default"` (iOS then follows `theme-color` per scheme) or keep translucent and paint the safe-area strip dark. Verify on device.
- Effort: S

### WQ-10 — Low — ~105 KiB unused JS on landing; crypto + socket.io modulepreloaded on every route
- Evidence: Lighthouse `unused-javascript`: `crypto-*.js` 43.5 KiB unused of 57.5 (76 %), `react-*.js` 37.9 of 67.9, `index-*.js` 26.4 of 34.9; `overallSavingsMs` 470 (LCP). `index.html` modulepreloads `crypto` and `socketio`; `src/App.tsx:7-11` imports all pages eagerly (no `React.lazy`). ~195 KiB br JS total on the landing.
- Impact: small on desktop; on throttled mobile it's part of the 2.7 s LCP. Given the SW precaches everything anyway, this only affects first visit.
- Fix: `React.lazy` `ChatPage`/`JoinPage` (which pull `crypto`/`socketio`); move `sweepEndedChats` (`App.tsx:50`) behind an idle callback or dynamic import so `/` and `/privacy` don't need the crypto chunk.
- Effort: M

### WQ-11 — Low — Font payload: cyrillic-ext inlined as base64 into render-blocking CSS; WOFF fallbacks shipped and precached
- Evidence: `dist/assets/index-BjunDHNe.css` is 41 KB raw / 14.4 KB br, of which 10.7 KB is 6 base64 `data:font` URLs (Plus Jakarta Sans cyrillic-ext 400/600/800 woff2+woff, under Vite's 4 KB `assetsInlineLimit`). 13 `@font-face` rules ship vietnamese/latin-ext/cyrillic-ext for 3 weights (`src/index.css:2-4` imports full-weight CSS). Every face also lists a `.woff` fallback; the build floor (`vite.config.ts` target chrome123/safari17.5/firefox125) all support woff2, yet `globPatterns` precaches 139 KB of `.woff`. Lighthouse `render-blocking-insight`: CSS 150–160 ms on mobile; `unused-css-rules` 11–12 KiB. No `<link rel="preload">` for the latin woff2 (fonts start at ~280 ms after CSS; `swap` hides it, so CLS stays ~0).
- Fix: import subset CSS only (`@fontsource/plus-jakarta-sans/latin-400.css`, `latin-ext-400.css`… as needed — same pattern already used for JetBrains Mono `latin-500.css`), or set `build.assetsInlineLimit` to exclude fonts; drop `woff` from `workbox.globPatterns`. Optionally preload `latin-800` (wordmark) and `latin-400`.
- Effort: S

### WQ-12 — Low — Precache is 1.3 MB, 415 KB of it unoptimised PNG icons, plus source SVGs
- Evidence: `sw.js` precache list includes `icons/icon-512.png` (166,677 B), `icon-maskable-512.png` (162,742 B), both 192s (~30 KB each), `apple-touch-icon.png` (26,844 B), and `icons/icon-source.svg` / `icon-source-maskable.svg` (design sources). Total precached ≈ 1,301,768 B.
- Impact: every install/update downloads ~1.3 MB on mobile data; icons only need to be fetched by the OS at install time.
- Fix: `pngquant`/`oxipng` the icons (512 flat-colour icon should be ~15–30 KB); exclude `icons/**` and `*source*.svg` from `globPatterns` (or move sources out of `public/`).
- Effort: S

### WQ-13 — Low — Manifest: dark-only colours, no screenshots, not precached; Phase 6 keys pending
- Evidence: `public/manifest.json` — `background_color`/`theme_color` `#0D0B0A` only (the HTML has light/dark metas, so splash is always dark — acceptable but worth a decision); no `screenshots` (Chrome shows the minimal install sheet instead of the richer one); `globPatterns` lacks `json`, so `/manifest.json` isn't precached. `launch_handler`/`handle_links` are already planned in Phase 6. Installability prerequisites (name, 192/512 + maskable icons, `start_url`, `display`, SW with fetch handler, HTTPS) all pass. Served as `application/json` (fine).
- Fix: add 1–2 `screenshots` (`form_factor: "narrow"` and `"wide"`); add `json` to `globPatterns` or `includeAssets`; keep the Phase 6 keys. `favicon.svg` draws "B" with `font-family="Georgia, serif"` — renders differently per OS; convert text to a path.
- Effort: S

### WQ-14 — Low — No per-route `<title>`
- Evidence: all routes share "BRNR: burner chats for two" (`index.html:8`; no `document.title`/`<title>` in `src`).
- Impact: tab/history/a11y context ("Privacy policy" page titled as the landing). React 19 hoists `<title>` rendered in components.
- Fix: render `<title>` in `PrivacyPage`, `ChatPage` ("Chat · BRNR"), `StartPage`.
- Effort: S

### WQ-15 — Info — Deploy artefacts served publicly
- Evidence: `/serve.json` → 200 `application/json` (exposes header config — harmless, CSP is public anyway); `/_redirects` (Cloudflare Pages leftover) and `wrangler.toml` describing a Pages deploy that isn't how prod runs.
- Fix: move `serve.json` out of `public/` (pass `--config`), delete `_redirects`/stale `wrangler.toml` if Pages is dead.
- Effort: S

## Not issues (checked)
- Compression: brotli for HTML/JS/CSS/SVG/JSON; gzip fallback; woff2/png correctly uncompressed.
- HTTP/2 everywhere, HTTP/3 advertised.
- CLS 0–0.001, TBT 0 ms on every run; a11y 100 (automated only).
- `theme-color` light/dark metas with `media`, and `ThemeApplier` (`App.tsx:19-40`) re-syncs them for pinned themes.
- SW strategy: API and socket.io `NetworkOnly`, navigation fallback with `/v1` + `/socket.io` denylist, `cleanupOutdatedCaches`, `clientsClaim`. Hourly `registration.update()` (`main.tsx:31`).
- No source maps in prod (`sourcemap: false`).

## Suggested order
1. WQ-1 + WQ-2 + WQ-3 together: one `serve.json` change (cache headers + scoped rewrite, drop `-s`), plus `robots.txt` (WQ-8). This fixes how deploys reach users.
2. WQ-5 (dashboard toggle) and WQ-6 (`updateSW(true)`).
3. WQ-4 (auth off the landing render path + `Access-Control-Max-Age`) brings mobile LCP under 2.5 s.
4. WQ-7, WQ-9 in Phase 6, and WQ-11/12/13 in Phase 8.

Verification still needed: real-device iOS standalone (WQ-9), field CWV (no CrUX yet), and a post-fix rerun of the same 6 Lighthouse runs.
