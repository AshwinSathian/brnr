# BRNR brand site at brnr., chat app at chat.brnr.

Status: building · Tier: full · Baseline: 4b72456 · Updated: 2026-12-04
Now: S2. Next: S3 (waits for the owner's go, and their choice on the sw.js /chat tabs).

## Outcome
brnr.ashwinsathian.com is a fast static brand site that says what BRNR is, what it can and can't protect, and starts a chat in one tap. The chat app moves to chat.brnr.ashwinsathian.com, served from Cloudflare's edge instead of the home server. Old invite links, bookmarks and installed copies still land somewhere that works.
Done when:
- `npm -w brnr-site run check` exits 0: build, budgets, SEO files, axe, Lighthouse (C1, C2)
- `npm -w brnr-site run test:e2e` exits 0: redirects keep the link's `#…`, the old service worker is removed, headers (C3)
- `npm run check:all` still exits 0 as a regression gate (C4, C10)
- `node scripts/web-live.mjs` exits 0: chat.brnr. serves the build just deployed, with the same headers serve.json sent (C5)
- `node scripts/site-live.mjs` and `node scripts/smoke-prod.mjs` print PASS against production (C6, C9)

## Decisions
- [one-way] The app moves to its own origin, `chat.brnr.ashwinsathian.com`, not a path under the site. Reason: the chat keys live in IndexedDB, which is per origin, so a path would put every page and script of the site in the same origin as the keys. A path would also mean rebasing the app (routes, service worker scope, manifest, asset URLs: about ten places). Rejected: `/chat` under the site, and `brnr-chat.ashwinsathian.com` (works, but reads as a second product). Decided: owner 2026-12-04.
- [one-way] Both hosts are Workers serving static assets only (no Worker script): `brnr-site` on `brnr.` and `brnr-web` on `chat.brnr.`. The home server keeps only the API (`brnr-api.`) behind the tunnel; the PM2 web process stays as the rollback until S4. Reason: Cloudflare's free certificate covers one level of subdomain, so a tunnel host at `chat.brnr.` would need the $10/month certificate add-on; a Workers Custom Domain gets its own certificate at no cost. Static asset requests are free and unlimited and don't count against the 100,000/day Workers limit Booklet shares. The app also stays up when the Mac is down, and loads from the edge. Rejected: keeping the app on the tunnel behind a proxying Worker (an extra origin hostname to hide, and every request through a script). Decided: owner 2026-12-04.
- [one-way] Cutover order: app live on `chat.` and smoke-tested first (S2), then `brnr.` switches to the site (S3). Old paths redirect with 301: `/c` → `chat.…/c` (browsers carry the `#…` across a redirect, so links already sent still join), `/chat` → `chat.…/chat`, `/start` → `chat.…/`. Reason: nothing breaks in between, and each step rolls back on its own. Decided: owner 2026-12-04.
- [one-way] The site serves a self-removing `/sw.js` for at least six months. Reason: returning visitors' browsers hold the app's service worker for `brnr.`, which would keep showing the old app instead of the site. Without it they never see the site. Decided: owner 2026-12-04.
- Both new Workers set `observability.enabled: false`. Reason: Cloudflare kept sampled request logs for 3 days, longer than the Privacy page promises (ZSEC-3, as on the fallback Worker).
- No JavaScript on the site. Zero bytes of script; CSS inlined with a CSP hash; two self-hosted font files at most. Reason: speed and a page that can't leak anything. The only script tag allowed is a Speculation Rules block (JSON, not executed) that prefetches the chat app on hover.
- The site is built by a small Node script in a new `brnr-site` workspace, with no package that isn't already in package-lock.json. Wrangler runs pinned through `npx -y wrangler@4.130.0`, as Lighthouse already is. Reason: four pages don't need a framework, and a new dependency is a door we don't need to open.
- Three pages and the plumbing: `/` (the pitch, how it works, what the server sees, when to use something else, limits, questions), `/security` (how it works and what it doesn't protect against), `/privacy` (moved from the app, which now links to it), plus 404, robots.txt, sitemap.xml, llms.txt, security.txt, an OG image. SPEC.md has the content and design spec. Reason: the research found the proof that persuades privacy buyers is specific (Yopass's "what the server stores", Signal's subpoena page), and that a short page beats a long one.
- The copy says plainly that BRNR is closed source and not independently audited, and that a web app's code comes from the server on every visit. Reason: it's true, voice.md requires it, and Privacy Guides' bar and the FTC's Zoom case show where overclaiming leads. Rejected: leaving it to the Security page only.
- All search and AI crawlers are allowed, training bots included. Reason: the owner wants to be cited, and blocking Google-Extended also drops Gemini's grounding. llms.txt ships because it costs nothing, not because it is known to help (97% of llms.txt files got no requests in a May 2026 study).
- The app is `noindex` everywhere; the site is the one indexed home. JSON-LD: WebSite, WebApplication (price 0, no ratings) and FAQPage matching the visible questions. Reason: no rich result exists for these without ratings or since May 2026, but the markup describes the product to machines, and invented ratings would break Google's policies.

## Out of scope
- Mobile. Its share links and Android `autoVerify` host already point at the wrong host (`brnr-api.…/c/`); that waits for the mobile e2ee plan.
- A rename, a new domain, translations, a blog, analytics of any kind.
- Getting listed elsewhere (AlternativeTo, Reddit, Privacy Guides). It matters more for AI citations than the page does, but it's the owner's work, not code.

## Questions
- None. The owner approves the one-way decisions above by running the implementation prompt; S1 records that.

## Assumptions
- No real users yet (owner, earlier plans), so chats open at the moment of cutover may be lost: chats last at most 24 hours and keys are per origin.
- The owner can do the Cloudflare dashboard steps in S3 and S4; the builder writes them out exactly and verifies each from outside.
- `chat.brnr.ashwinsathian.com` has no DNS record yet (a Custom Domain can't be created over an existing CNAME).

## Slices

### S1: The site, built and checked locally [done]
Goal: `brnr-site/` builds the three pages, 404 and SEO files from SPEC.md, passes C1–C3 against `wrangler dev`, and deploys to a workers.dev preview only. Production is untouched.
Touch: `brnr-site/ (new)`, `brnr-site/wrangler.jsonc (new)`, `brnr-site/public/_redirects (new)`, `package-lock.json`, `scripts/site-gates.mjs (new)`, `scripts/site-gates.test.mjs (new)`, `package.json`, `scripts/web-tells.sh`, `docs/plans/brand-site/`
Checks: C1, C2, C3
- Risk: inlined CSS and the font preload push the page over budget. Detect: C1's byte budgets. Fallback: drop the body face to the system stack on the site only.
- Risk: the copy overclaims. Detect: C1 runs web-tells.sh and a banned-claims list (unhackable, military-grade, audited, anonymous, untraceable, zero-knowledge, open source, Signal Protocol). Fallback: rewrite, never allow-list.

### S2: The app on chat.brnr. from the edge [todo]
Goal: the web app deploys with `npm -w brnr-web run deploy` to the `brnr-web` Worker on `chat.brnr.ashwinsathian.com`, with the same headers serve.json sends today, and the API accepts that origin. `_headers` becomes the one source of the app's headers: serve.json is deleted and web-gates.mjs serves the build with `_headers`. Web rollback is `npx -y wrangler@4.130.0 rollback` for `brnr-web`, in rollback.sh and MAINTENANCE.md. `brnr.` still serves the app from the tunnel.
Touch: `brnr-web/wrangler.jsonc (new)`, `brnr-web/public/_headers (new)`, `brnr-web/package.json`, `brnr-web/.assetsignore (new)`, `brnr-web/serve.json`, `scripts/web-gates.mjs`, `scripts/rollback.sh`, `brnr-api/src/chat/chat.gateway.ts`, `brnr-api/ecosystem.config.js`, `brnr-api/src/config/env.schema.ts`, `brnr-api/src/main.ts`, `infra/fallback-worker/src/index.js`, `infra/fallback-worker/test/index.test.mjs`, `scripts/web-live.mjs (new)`, `scripts/smoke-prod.mjs`, `scripts/release.mjs`, `scripts/release.test.mjs`, `MAINTENANCE.md`, `docs/plans/brand-site/`
Checks: C4, C5, C7
- Risk: a header serve.json sets is lost in `_headers` (CSP, no-cache on sw.js). Detect: C5 diffs headers path by path between the two hosts and checks the `brnr-build` meta matches the local build. Fallback: fix `_headers` before S3.
- Risk: the zone's Browser Cache TTL (4 h on sw.js today) overrides `_headers`. Detect: C5 compares `cache-control` on `/sw.js`. Fallback: owner sets Browser Cache TTL to "Respect existing headers" (already an open owner task).

### S3: Cutover: the site takes brnr. [todo]
Goal: `brnr.ashwinsathian.com` serves the site; old paths redirect; the app's Privacy page is deleted and its links point at the site's (web-gates.mjs drops `/privacy` from its routes); the old service worker removes itself; the tunnel and the fallback Worker no longer route `brnr.`. The PM2 web process stays until S4 as the rollback.
Touch: `brnr-web/index.html`, `scripts/web-gates.mjs`, `brnr-web/src/App.tsx`, `brnr-web/src/pages/StartPage.tsx`, `brnr-web/src/pages/PrivacyPage.tsx`, `brnr-web/src/components/`, `brnr-web/tests/e2e/`, `brnr-web/public/.well-known/security.txt`, `infra/fallback-worker/wrangler.jsonc`, `infra/fallback-worker/src/index.js`, `infra/fallback-worker/test/index.test.mjs`, `infra/fallback-worker/README.md`, `scripts/brnr-probe.sh`, `scripts/site-live.mjs (new)`, `scripts/rollback.sh`, `MAINTENANCE.md`, `DEVELOPMENT.md`, `README.md`, `SECURITY.md`, `brnr-web/README.md`, `docs/plans/brand-site/`
Checks: C6, C9
- Risk: a returning visitor keeps the old app. Detect: C3 (local) and C6 (live) fetch `/sw.js` and check it unregisters. Fallback: keep `/sw.js` live; it runs on the next navigation.
- Risk: the switch leaves `brnr.` with no certificate or no record for a few minutes. Detect: C6 from outside. Fallback: remove the site's Custom Domain, re-add the tunnel ingress, DNS record and fallback route; PM2 web is still running (all written out in MAINTENANCE.md before the switch).

### S4: After a week: close the old origin [todo]
Goal: the API and fallback Worker stop accepting `https://brnr.ashwinsathian.com` as an app origin; the PM2 web process, its watchdog and the `brnr.` ingress in the tunnel config are removed; owner tasks are done or recorded.
Touch: `brnr-api/ecosystem.config.js`, `brnr-api/src/config/env.schema.ts`, `brnr-api/src/main.ts`, `brnr-api/src/chat/chat.gateway.ts`, `infra/fallback-worker/src/index.js`, `scripts/server-setup.sh`, `scripts/rollback.sh`, `MAINTENANCE.md`, `docs/plans/brand-site/`
Checks: C8, C10
- Risk: removing the origin breaks a stale client. Detect: C8 shows API 4xx from that origin only. Fallback: none needed; the site has no app left to call it.

## Log
- 2026-12-04: Plan started at 4b72456.
- 2026-12-04: Survey (hosting, host references, service worker, API origins) and research (competitors, SEO/AEO/GEO, trust content, Cloudflare certificates and Workers assets) done in this session; findings are in the Decisions and SPEC.md.
- 2026-12-04: Plan review (fix first, 8 Important): the protocol is the hybrid X25519 + ML-KEM-1024 handshake, not X3DH; the hero fuse is ink and focus follows design-system.md; PM2 web stays as the rollback until S4 and S2 owns the Worker rollback; brnr-site's wrangler and redirects move to S1; web-gates, serve.json, chat.gateway.ts and package-lock join Touch; C4/C10 are named as regression gates and C5 checks the live build id; the old service worker is tested in a browser with the real app worker; the banned-claims check uses exact allowed sentences; observability is off on both Workers; owner SEO steps are listed. All ten findings applied.
- 2026-12-04: Approved by the owner through the implementation prompt (PROMPT.md), including the four one-way decisions.
- 2026-12-04 22:45: jig verify S1: C1 pass; C2 pass; C3 pass
- 2026-12-04: S1 decisions and deviations for the owner. (1) The CSP adds `connect-src 'self'` to SPEC's: Lighthouse's robots.txt audit fetches from inside the page, and without it SEO scored 92; the page runs no script, so nothing can use it (SPEC updated). (2) The draft's "Can't see: your safety number" was dropped: brnr-e2ee SPEC §11 computes it from public inputs, so the server could too; the Security page now says it comes from the public keys and the handshake. (3) The sw.js `/chat` exemption can't do what SPEC wants: `Client.url` is the URL a tab loaded with in Chromium, Firefox and WebKit (measured), and the app reaches `/chat` through the history API, so a chat in progress on brnr. is reloaded and lost when the new worker activates; only a tab loaded at `/chat` (a chat that was reloaded) is spared. Kept as written under the plan's "no real users" assumption, pinned by C3; owner to choose before S3 between this and reloading no tab (returning visitors would then see the old app once). (4) "How it works" timer copy corrected against brnr-web/src/lib/ttlCopy.ts (1 h and 4 h burn per message; every chat ends by 24 h; "until you both leave" is 10 minutes after), added to SPEC's fact table. (5) Ports: 8791 was taken by another local app, so the suite uses 8811 and 8812. compatibility_date is 2026-09-15, the newest wrangler 4.130.0's workerd supports.
- 2026-12-04: S1 loupe pass on /, /security, /privacy and the 404 at 390 and 1440, light and dark (measure, interact and stress runners): 0 fails. Fixed: grid tracks grew to a long line's min-content (a sideways scroll at 320 px and under text spacing), the phone header now holds Start a chat (Security and Privacy are in the footer), focus states on the wordmark, prose and footer links, 44 px targets for standalone links, long email addresses wrap, the FAQ chevron's 4 px overflow. Declined: the 76 px display h1 grows to about 110 px, not 152, at 200% root size (it's rem-based, so browser zoom scales it in full, and doubling a line that size would push the page's only action off a laptop screen); 44 px for inline links in sentences (WCAG 2.5.8's inline exception).
- 2026-12-04: S1 deployed to the workers.dev preview only (`brnr-site`, account 5e8cabf1, version f3bd056b). Checked from outside: the three pages 200, /nope 404 with the site's page, `x-robots-tag: noindex`, the CSP and the other headers, immutable fonts, and the three 301s. Observability is off in wrangler.jsonc; the dashboard setting wasn't read. Speculation Rules prefetch was confirmed in Chromium (C3 sees the hover prefetch from a cross-site origin); same-site in Chrome on brnr. can only be checked after S3. The MAINTENANCE.md note for sw.js (keep until 2027-06) is written in S3, which owns MAINTENANCE.md.
- 2026-12-04: S1 review round 1 (jig-reviewer, diff mode): fix first, 2 Important. Fixed: the Security page's safety-number sentence. Taken to the owner: the sw.js `/chat` exemption (above), with the test now pinning what happens to a tab moved to /chat in-app. Nits fixed: timer copy, focus matches hover on every control, the CSP deviation logged; the noindex header was checked live; the MAINTENANCE.md note moves to S3.
- 2026-12-04 22:54: jig verify S1: C1 pass; C2 pass; C3 pass
- 2026-12-04: S1 review round 2: ready. Two comments that still called a tab on /chat a chat in progress were corrected. S1 done: brnr-site builds three pages, a 404 and the plumbing from SPEC.md with no framework, no dependency and no page script; scripts/site-gates.mjs and its test hold the static gates and the banned-claims list, brnr-site/tests/site.spec.mjs the browser checks against wrangler dev, and the site is live only at brnr-site.ashwinsathyan19.workers.dev.
- 2026-12-04 22:59: jig verify S1: C1 pass; C2 pass; C3 pass
