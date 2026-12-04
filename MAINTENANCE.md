# BRNR Maintenance Notes

Owner runbook for the production stack: the web app on the `brnr-web` Worker
(https://chat.brnr.ashwinsathian.com, static assets on Cloudflare's edge, account
`5e8cabf1f94e15e681dfe58d4164a8ed`), and on this machine `brnr-api` (PM2 on 127.0.0.1:3000,
https://brnr-api.ashwinsathian.com) and BRNR's own Redis (127.0.0.1:6380, LaunchAgent
`com.brnr.redis`). cloudflared is the only way in to this machine. Until S3 of
`docs/plans/brand-site` switches it to the brand site, https://brnr.ashwinsathian.com still serves
the same app from `serve` under PM2 on 127.0.0.1:4174, which stays as the web rollback until S4.

## Monthly
- Renew the warrant canary in `brnr-web/src/pages/PrivacyPage.tsx`: change "As of <Month Year>"
  in the "Warrant Canary" section to the current month (e.g. "As of November 2026" → "As of
  December 2026"), then deploy the web app.
- `brnr-web/src/pages/canary.test.ts` fails once that month is two or more months old. It runs in
  `npm -w brnr-web run test`, so a missed renewal fails `npm run check:all` and with it every
  `git push` (the pre-push hook) and the pre-commit hook.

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
  The builds only switch `dist`, so the old API keeps running until the reload, and the web (PM2's
  copy on brnr.) and API change protocol within seconds of each other. The upload to the
  `brnr-web` Worker on chat.brnr. comes last because it's the step that can fail on its own
  (network, an expired `wrangler login`); rerun `npm -w brnr-web run upload` until it succeeds.
  For a web-only release, `npm -w brnr-web run deploy` is build plus upload. The Worker's headers
  are in `brnr-web/public/_headers`.
  Check both hosts after: `node scripts/web-live.mjs https://brnr.ashwinsathian.com https://chat.brnr.ashwinsathian.com`
  (same build id, same bytes, serve.json's headers on both). After an `ALLOWED_ORIGIN` change in
  `brnr-api/ecosystem.config.js`, restart with `pm2 startOrReload brnr-api/ecosystem.config.js --only brnr-api --update-env`;
  a plain `pm2 restart` keeps the old environment. Each build goes into
  `brnr-<app>/releases/<stamp>-<sha>/` and switches `dist` to it; the newest 5 are kept. The live id is in `/v1/health` (`build`) and in
  `<meta name="brnr-build">` on the web app.
- `scripts/release.mjs` (what both `build` scripts run) refuses to build off `main` or with
  uncommitted changes. `BRNR_RELEASE_FORCE=1` overrides it with a warning, and the release id then
  ends in `-dirty` if the tree was dirty.
- Rollback: `scripts/rollback.sh web` or `scripts/rollback.sh api` (one release back; pass an id from
  `ls brnr-<app>/releases` to pick one). The API rollback reloads PM2 and waits for `/v1/health`.
  The web rollback switches `dist` and uploads that same release to the Worker, then prints the
  build id from both hosts. It refuses a release built before `_headers` existed (every release
  before 2026-12-05), which would put chat.brnr. on the edge with no CSP or HSTS. For one of
  those, or with this machine down, roll the Worker back on its own:
  `cd brnr-web && npx -y wrangler@4.130.0 rollback -m "<why>"` (the version before the live one;
  `npx -y wrangler@4.130.0 versions list` there lists them), and PM2's copy with
  `node scripts/release.mjs web rollback <id>`.
  Until the Worker has a second version (its first upload was 2026-12-05) there is nothing to roll
  back to: if that upload is bad, `cd brnr-web && npx -y wrangler@4.130.0 delete` takes chat.brnr.
  down with its Custom Domain, and brnr. (PM2) keeps serving the app until S3.
- `brnr-web/serve.json` holds the same headers for the PM2 copy. `scripts/web-gates.mjs` (in
  `check:all`) serves the build through `wrangler dev` and fails if any path is missing a header
  serve.json sets, or has another value, Cache-Control and connect-src included. serve.json goes
  when S4 removes the PM2 web process.
- Each API release carries its own copy of `brnr-contracts` and of `brnr-e2ee` with its
  dependencies (`releases/<id>/node_modules/`), so rolling back the API rolls contracts and the
  crypto library back too, and a later `npm run build:contracts` or `npm install` never changes
  what is live. The web build bundles both already. Other dependencies stay shared, so going back
  across another dependency change needs a rebuild. The five API releases built before 2026-12-04
  had no `brnr-e2ee` copy; 1.1.0 was copied into each by hand when 2.0 was installed.
- Roll back API and web together across a protocol change (brnr-e2ee 1.x to 2.0 is one): a web
  release on one protocol can't use an API on the other.

## Alerts and the production smoke test
- The PM2 watchdog runs `~/.brnr/brnr-probe.sh` about once a minute against
  `https://brnr-api.ashwinsathian.com/v1/health` and `https://brnr.ashwinsathian.com/`. Three failures
  in a row post a macOS notification naming what is down; recovery posts another.
- `~/.brnr/brnr-probe.sh` is a copy of `scripts/brnr-probe.sh`. After editing the script, re-run
  `bash scripts/server-setup.sh` to copy it again.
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
