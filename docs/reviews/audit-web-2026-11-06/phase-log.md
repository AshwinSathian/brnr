# Phase log — PLAN-web-audit-2026-11.md

## Phase H — Hotfix and delivery hygiene (2026-11-06)

**Done**
- `/metrics` answers only direct loopback scrapes; anything carrying `cf-ray`/`cf-connecting-ip` or from another peer gets 404 (SEC-3, TO-1).
- `brnr-web/serve.json` (moved out of `public/`, loaded with `-c ../serve.json`, no longer served): `no-cache` on HTML, `sw.js`, `manifest.json`, `robots.txt`; `immutable` on `assets/**`; only extension-less paths rewrite to `index.html` (`"!**/*.*"`), so a missing `.js` is a 404, not HTML (WQ-1/2/3). COOP `same-origin`, CSP `form-action 'none'` (SEC-10). `serve -s` dropped. `_redirects` and `wrangler.toml` deleted (WQ-15).
- One service-worker update path, `src/lib/swUpdate.ts`: the banner and `CLIENT_OUTDATED` both activate the waiting worker and reload on `controllerchange`, with a 6 s fallback (WQ-6, CQ-8). Dead `runtimeCaching` and `onOfflineReady` removed (CQ-7).
- Precache 1282 → 684 KiB: latin-only font subsets, no `.woff`, install icons not precached, manifest precached. Crypto chunk regex fixed for `brnr-e2ee` (main chunk 244 → 114 kB) (CQ-4, CQ-6, WQ-10/11/12).
- `public/robots.txt` disallows `/start`, `/c`, `/chat` (WQ-8).
- Device register DTO no longer has the push `token` field (unbounded; push is gone) (SEC-1). OTP pool capped at 100 per seat (SEC-5).
- Fallback Worker keeps reporting the shared count but never refuses traffic at 95 % (SEC-4).
- Production CORS/WS allowlist is the web origin only (TO-16). `verify`/`typecheck` use `tsc --noEmit`, so `git push` no longer rewrites `brnr-api/dist` (TO-2). Playwright defaults to `:4175` (TO-8). CI skips brnr-mobile and has a Redis service (TO-4). `serve@14.2.6` is a pinned brnr-web devDependency and PM2 runs it from `node_modules` (SEC-8). zod 4.6.7 (TO-13). Dead Nest scaffold e2e spec removed (TO-7). DEVELOPMENT.md drift fixed (TO-17).

**Deviations**
- noindex meta not added: `robots.txt` Disallow already stops crawling, and crawlers never see a noindex on a disallowed page.
- Font preload not added: mobile LCP is gated by the boot sign-in call (Phase 3), not fonts. Revisit after Phase 3.
- Icons not recompressed (no oxipng/pngquant on the machine); excluded from precache instead.
- multer advisory remains (pinned by `@nestjs/platform-express` 12.2.0); no upload route exists.
- `token` removal breaks brnr-mobile registration with native push tokens; brnr-mobile is out of scope (no compat shims).
- Worker deploy blocked by the session's permission classifier → owner step.

**AC evidence**
- `curl https://brnr-api.ashwinsathian.com/metrics` → 404; `curl http://127.0.0.1:3000/metrics` → 200.
- CORS preflight from `Origin: http://localhost:5173` → no `access-control-allow-origin`.
- Origin (`127.0.0.1:4174`): `/`, `/chat`, `/c/abc` 200 `no-cache` + COOP; `/assets/missing.js` 404; `/serve.json` 404; `/sw.js` `no-cache`.
- Public edge: `/` and `/chat` `no-cache` DYNAMIC; `/sw.js` and `/robots.txt` still edge-cached from before (age 2478 s, `max-age=14400`) → expire on their own or purge.
- jest: API 108/108 (new `metrics.controller.spec.ts`, OTP cap test). vitest: web 236/236. Worker `node --test` 12/12. `npm run check:all` exit 0.
- e2e against `serve` + `serve.json` on :4175 with the local API on :3200: mocked suite 89/89 (2 routing failures found and fixed by the extension-less rewrite), `09-lifecycle` 10/10 (5.1 min).

**Review findings**
- Fixed: Reload could do nothing on a first-visit tab (vite-plugin-pwa only reloads on `controlling` when `isUpdate`); now reloads on `controllerchange` + timeout. `lint:fix` glob. Worker README.
- Deferred: dead `daily-limit` UI/copy in web + Worker → Phase 5 connectivity item. Dead device-repo push token code → Phase S CQ-12.
- Deploy note: brnr-web PM2 app must be re-created (`pm2 delete brnr-web && pm2 start brnr-web/ecosystem.config.cjs && pm2 save`), not restarted. Done.

**Follow-ups**
- Owner: deploy Worker + fail-open route mode; optional purge; disable Cloudflare Web Analytics injection.
- Lighthouse re-run after the edge `sw.js` copy expires.
- Next: Phase R (dedicated Redis, releases + rollback, monitoring).
