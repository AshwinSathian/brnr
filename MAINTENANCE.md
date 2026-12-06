# BRNR Maintenance Notes

Owner runbook for the production stack: the web app on the `brnr-web` Worker
(https://chat.brnr.ashwinsathian.com, static assets on Cloudflare's edge, account
`5e8cabf1f94e15e681dfe58d4164a8ed`), and on this machine `brnr-api` (PM2 on 127.0.0.1:3000,
https://brnr-api.ashwinsathian.com) and BRNR's own Redis (127.0.0.1:6380, LaunchAgent
`com.brnr.redis`). cloudflared is the only way in to this machine, for the API only. The brand
site https://brnr.ashwinsathian.com is the `brnr-site` Worker (static assets, same account). This
machine serves no web pages.

## Monthly
- Renew the warrant canary in `brnr-site/src/pages/privacy.html`: change "As of <Month Year>"
  in the "Warrant canary" section to the current month (e.g. "As of November 2026" → "As of
  December 2026"), then `npm -w brnr-site run deploy`.
- `scripts/site-gates.mjs` fails once that month is two or more months old. It runs in
  `npm -w brnr-site run check`, so a missed renewal fails `npm run check:all` and with it every
  `git push` (the pre-push hook).

## Quarterly
- Check for a new `brnr-e2ee` release ([changelog](https://github.com/AshwinSathian/brnr-e2ee/blob/main/CHANGELOG.md)); bump the exact version in brnr-web, brnr-api and brnr-contracts, run `npm install --ignore-scripts`, then `npm run check:all`.

## brnr-mobile is outside the checks
- `verify`, `check:all` and CI skip brnr-mobile. It is still on `brnr-e2ee` 1.1.0 (protocol 2),
  which the 2.0 migration left out of scope; the server refuses its hellos with
  `CLIENT_OUTDATED`, and it no longer compiles. Migrate it to protocol 3 and put it back in the
  checks before it ships again. Web and mobile must ship on the same protocol.
- `scripts/e2ee-1x-guard.sh` (in `check:all`) fails on any brnr-e2ee 1.x name outside
  changelogs, plans, reviews and brnr-mobile.

## Redis
- Ping: `REDISCLI_AUTH=$(awk '$2=="default"{print substr($4,2)}' ~/.brnr/redis/auth.conf) redis-cli -p 6380 --user default ping`.
- It does not persist, so it needs no AOF/RDB care. A restart (`launchctl kickstart -k gui/$(id -u)/com.brnr.redis`,
  or `bash infra/redis/install.sh`) drops every chat.
- `INFO memory` → `used_memory_human` should stay far below 256 MB. At 70 % of `maxmemory` the API
  refuses new chats, at 90 % new messages and reports, and at 100 % Redis refuses writes
  (`noeviction`) rather than evict.

## Releases and rollback
- Deploy order: `npm run build:contracts && npm -w brnr-api run build && npm -w brnr-web run build && pm2 startOrReload brnr-api/ecosystem.config.js --only brnr-api --update-env && npm -w brnr-web run upload`.
  The builds only switch `dist`, so the old API keeps running until the reload. The upload to the
  `brnr-web` Worker on chat.brnr. comes last because it's the step that can fail on its own
  (network, an expired `wrangler login`); rerun `npm -w brnr-web run upload` until it succeeds.
  For a web-only release, `npm -w brnr-web run deploy` is build plus upload. The Worker's headers
  are in `brnr-web/public/_headers`.
  Check it after: `node scripts/web-live.mjs` (every path of `brnr-web/dist` on chat.brnr., byte
  for byte, with the headers `_headers` sets). After an `ALLOWED_ORIGIN` change in
  `brnr-api/ecosystem.config.js`, restart with `pm2 startOrReload brnr-api/ecosystem.config.js --only brnr-api --update-env`;
  a plain `pm2 restart` keeps the old environment. Each build goes into
  `brnr-<app>/releases/<stamp>-<sha>/` and switches `dist` to it; the newest 5 are kept. The live id is in `/v1/health` (`build`) and in
  `<meta name="brnr-build">` on the web app.
- `scripts/release.mjs` (what both `build` scripts run) refuses to build off `main` or with
  uncommitted changes. `BRNR_RELEASE_FORCE=1` overrides it with a warning, and the release id then
  ends in `-dirty` if the tree was dirty.
- Rollback: `scripts/rollback.sh web` or `scripts/rollback.sh api` (one release back; pass an id from
  `ls brnr-<app>/releases` to pick one). The API rollback reloads PM2 and waits for `/v1/health`.
  The web rollback switches `dist`, uploads that release to the Worker and runs web-live.mjs. It refuses a release built before `_headers` existed (every release
  before 2026-12-05), which would put chat.brnr. on the edge with no CSP or HSTS. For one of
  those, or with this machine down, roll the Worker back on its own:
  `cd brnr-web && npx -y wrangler@4.171.0 rollback -m "<why>"` (the version before the live one;
  `npx -y wrangler@4.171.0 versions list` there lists them).
- `scripts/web-gates.mjs` (in `check:all`) serves a fresh build through `wrangler dev` and runs
  the same web-live.mjs check on it; `scripts/e2e-stack.sh` serves the e2e build the same way, with brnr-worker behind its binding.
- Each API release carries its own copy of `brnr-contracts` and of `brnr-e2ee` with its
  dependencies (`releases/<id>/node_modules/`), so rolling back the API rolls contracts and the
  crypto library back too, and a later `npm run build:contracts` or `npm install` never changes
  what is live. The web build bundles both already. Other dependencies stay shared, so going back
  across another dependency change needs a rebuild. The five API releases built before 2026-12-04
  had no `brnr-e2ee` copy; 1.1.0 was copied into each by hand when 2.0 was installed.
- Roll back API and web together across a protocol change (brnr-e2ee 1.x to 2.0 is one): a web
  release on one protocol can't use an API on the other.

## Backend (brnr-worker)
- One Worker and a Durable Object per chat (`docs/plans/cf-backend`). The app reaches it through
  chat.brnr.'s own Worker over a service binding; `brnr-api.` routes to it directly for health
  and the report admin API. Deploy: `cd brnr-worker && npx -y wrangler@4.171.0 deploy`, then
  `node scripts/worker-smoke.mjs --target prod` (one real chat, then a per-IP probe that ends by
  using up this machine's limit for a minute; run `scripts/smoke-prod.mjs` before it, not after).
- Owner, once, before the first deploy (done 2026-12-06 unless noted):
  - Spending limits for Workers and for Durable Objects, "Block usage" on, read back in the
    dashboard (Billing > Spend limits). Set at $1 each. They are account-wide: a block also
    pauses Booklet, Tavern and the games.
  - The report key pair: `node scripts/review-reports.mjs keygen` keeps the private key outside
    the repo; its public half is `REPORT_PUBLIC_KEY` in `brnr-worker/wrangler.jsonc`.
  - `REPORT_ADMIN_TOKEN` (not set yet on 2026-12-06): `cd brnr-worker && npx -y wrangler@4.171.0 secret put REPORT_ADMIN_TOKEN`
    (at least 32 random bytes; the review script reads the same value). Until it is set, every
    admin request is 401 and reports can't be listed; reports are still accepted and sealed.
- Rollback: `cd brnr-worker && npx -y wrangler@4.171.0 rollback -m "<why>"` (code only; the
  stored chats and the route stay).

## Brand site
- Deploy: `npm -w brnr-site run deploy` (build, static gates, upload). Then
  `node scripts/site-live.mjs` (C6): every page and file byte for byte against `brnr-site/dist`,
  every header `_headers` sets, the three 301s. It fails if Cloudflare rewrites a response, for
  example a script injected by JavaScript Detections (Bot Fight Mode; `no-transform` on every
  response stops it), Web Analytics' automatic beacon, or a managed `robots.txt`. If one of those
  shows up, turn that feature off for the zone (owner, dashboard) rather than loosening the check.
- Rollback: `cd brnr-site && npx -y wrangler@4.130.0 rollback -m "<why>"` (the version before the
  live one; `versions list` there lists them).
- Keep `brnr-site/public/sw.js` until at least 2027-06. It removes the old app's service worker
  from browsers that installed the app on brnr. before 2026-12-05, and a browser only meets it
  when that old worker asks for `/sw.js`.

- `brnr.` became the site on 2026-12-05 (`docs/plans/brand-site`, S3). A Worker's Custom Domain
  can't take over a hostname that has a tunnel CNAME (API code 100117): delete the record first.

## Alerts and the production smoke test
- The PM2 watchdog runs `~/.brnr/brnr-probe.sh` about once a minute against
  `https://brnr-api.ashwinsathian.com/v1/health` and `https://chat.brnr.ashwinsathian.com/`. Three failures
  in a row post a macOS notification naming what is down; recovery posts another.
- `~/.brnr/brnr-probe.sh` is a copy of `scripts/brnr-probe.sh`. After editing the script, re-run
  `bash scripts/server-setup.sh` to copy it again (it also rewrites the watchdog,
  `~/.brnr/pm2-watchdog.sh`, which keeps brnr-api up).
- Production smoke, by hand: `node scripts/smoke-prod.mjs [base-url]` (default
  https://chat.brnr.ashwinsathian.com). Two headless browsers create a chat, join it, send a message
  each way and wipe it. It prints one line per step and `PASS` or `FAIL <reason>`, never the chat
  code, and exits 1 on the first failed step. Each run creates one real chat, which counts against
  the API's per-IP create limit.
- Production smoke, through the watchdog: `touch ~/.brnr/smoke.request`. The next probe deletes
  the request, runs `scripts/smoke-prod.mjs` once, writes a timestamp and its output to
  `~/.brnr/smoke.last` (`cat ~/.brnr/smoke.last`), and posts a notification only if it failed.

## Chat lifecycle
- Env: `SESSION_GRACE_SEC` (default 600): a "session" chat ends this long after both seats go
  offline. `JWT_ACCESS_TTL_SEC` (default 15 min) and `JWT_REFRESH_TTL_SEC` (default 24 h: a refresh
  401 mints a new burner, so no burner needs to outlive a chat). Device records live 24 h.
- Chats end 24 h after creation whatever happens. `chat:<code>:record` (a HASH) stays until 24 h
  after that, so late hellos get "ended"; seats, nicknames and messages expire with the chat.
- If session chats don't end, list the chats waiting out their grace (score = deadline, ms):
  `REDISCLI_AUTH=$(awk '$2=="default"{print substr($4,2)}' ~/.brnr/redis/auth.conf) redis-cli -p 6380 --user default ZRANGE brnr:grace 0 -1 WITHSCORES`.
  The API sweeps it every 60 s; an overdue entry means the API is down or presence thinks someone
  is still connected.
- Presence and grace timers live in the API process: run one instance.

## Protocol ideas (not scheduled)
- Forward secrecy improvement: delete ratchet state after N messages without reply
- Multi-device support: prekey bundles per device, not per participant
