# BRNR Maintenance Notes

Owner runbook for the production stack, all on Cloudflare (account
`5e8cabf1f94e15e681dfe58d4164a8ed`): the web app on the `brnr-web` Worker
(https://chat.brnr.ashwinsathian.com, static assets plus a small script that hands `/v1/*` to the
backend over a service binding), the backend on the `brnr-worker` Worker with one Durable Object
per chat (also at https://brnr-api.ashwinsathian.com, a Custom Domain, for health and the report
admin API), and the brand site https://brnr.ashwinsathian.com on the `brnr-site` Worker. Nothing
runs on this machine.

## Monthly
- Renew the warrant canary in `brnr-site/src/pages/privacy.html`: change "As of <Month Year>"
  in the "Warrant canary" section to the current month (e.g. "As of November 2026" → "As of
  December 2026"), then `npm -w brnr-site run deploy`.
- `scripts/site-gates.mjs`, and so `npm run check:all`, warns once that month is two or more months
  old. It is the owner's statement, so nothing renews it for them, and nothing else waits for it.

## Quarterly
- Check for a new `brnr-e2ee` release ([changelog](https://github.com/AshwinSathian/brnr-e2ee/blob/main/CHANGELOG.md)); bump the exact version in brnr-web, brnr-worker and brnr-contracts, run `npm install --ignore-scripts`, then `npm run check:all`.

## brnr-mobile is outside the checks
- `verify`, `check:all` and CI skip brnr-mobile. It is still on `brnr-e2ee` 1.1.0 (protocol 2),
  which the 2.0 migration left out of scope. It still speaks the deleted Socket.IO API and
  no longer compiles. Migrate it to protocol 3 and put it back in the
  checks before it ships again. Web and mobile must ship on the same protocol.
- `scripts/e2ee-1x-guard.sh` (in `check:all`) fails on any brnr-e2ee 1.x name outside
  changelogs, plans, reviews and brnr-mobile.

## Deploying
- `npm -w brnr-web|brnr-worker|brnr-site run deploy` runs `scripts/deploy.sh`: origin/main in a
  worktree of its own, whatever is checked out, a fresh install, `check:all`, build, upload, then
  the live check named below. It takes more than ten minutes. If
  that fails five times in about two minutes, the deployment just before it gets the traffic back.
  After somebody else's deploy it leaves what is live alone and says so.
- brnr-worker doesn't go back by itself when the release has a Durable Object migration or changes
  `brnr-worker/src`, `brnr-contracts/src` or the lockfile: older code could misread the chats that the new version stored. The same holds
  when the version before wasn't uploaded by this script. It then says so and stops: fix forward,
  or wait until the chats have ended (24 h) before rolling back.

## Releases and rollback (web)
- Once a release is live and checked, the deploy copies it to `brnr-web/releases/<stamp>-<sha>/` of
  the checkout it was started in and switches `dist` to it; the newest 5 are kept. If the upload
  fails (network, an expired `wrangler login`), run the deploy again. The Worker's headers are in `brnr-web/public/_headers`. The live id
  is in `<meta name="brnr-build">`.
  Live check: `node scripts/web-live.mjs` (every path of `brnr-web/dist` on chat.brnr., byte
  for byte, with the headers `_headers` sets), then the backend's through the app's own origin.
- `scripts/release.mjs` (what `build` runs) refuses to build off `main` or with uncommitted
  changes. `BRNR_RELEASE_FORCE=1` overrides it with a warning, and the release id then ends in
  `-dirty` if the tree was dirty.
- Rollback: `scripts/rollback.sh web` (one release back; pass an id from `ls brnr-web/releases` to
  pick one, and `--dry-run` to see what it would do). It switches `dist`, uploads that release and
  runs web-live.mjs. It refuses any release older than `20261206T000127-949fbea`, the first on the
  new backend: an older client calls the deleted API. Without a local release, roll the Worker
  back to a named version only: `cd brnr-web && npx -y wrangler@4.171.0 versions list`, then
  `npx -y wrangler@4.171.0 rollback <version-id> -m "<why>"`. Never run `rollback` without an id:
  the oldest version that works is d763643c (2026-12-06); everything before it is pre-cutover.
- `scripts/web-gates.mjs` (in `check:all`) serves a fresh build through `wrangler dev` and runs
  the same web-live.mjs check on it; `scripts/e2e-stack.sh` serves the e2e build the same way, with
  brnr-worker behind its binding.

## Backend (brnr-worker)
- One Worker and a Durable Object per chat (`docs/plans/cf-backend`). The app reaches it through
  chat.brnr.'s own Worker over a service binding; `brnr-api.` routes to it directly for health
  and the report admin API. Live check: `node scripts/worker-smoke.mjs --target prod --only-new`.
  By hand after a change to the limits, the same without `--only-new` (health, admin, a create without a Turnstile
  token refused 403, a missing room's 4404, then a per-IP probe that ends by using up this
  machine's limit for a minute; run `scripts/smoke-prod.mjs` before it, not after). A real chat
  needs a browser: start one on chat.brnr., join it from a private window, send a message each
  way, then Wipe chat.
- Deploy order when the socket protocol or the create body changes: brnr-worker first, then
  brnr-web. A newer app offers subprotocols an older Worker doesn't answer, and its sockets fail.
- Owner, once, before the first deploy (done 2026-12-06 unless noted):
  - Spending limits for Workers and for Durable Objects, "Block usage" on, read back in the
    dashboard (Billing > Spend limits). Set at $1 each. They are account-wide: a block also
    pauses Booklet, Tavern and the games.
  - The report key pair: `node scripts/review-reports.mjs keygen` keeps the private key outside
    the repo; its public half is `REPORT_PUBLIC_KEY` in `brnr-worker/wrangler.jsonc`.
  - `REPORT_ADMIN_TOKEN` (set by 2026-12-06): `cd brnr-worker && npx -y wrangler@4.171.0 secret put REPORT_ADMIN_TOKEN`
    (at least 32 random bytes; the review script reads the same value). Without it, every
    admin request is 401 and reports can't be listed; reports are still accepted and sealed.
  - Turnstile (set 2026-12-06), two widgets, hostname chat.brnr. only. The app runs the invisible
    one first and shows the managed one (a checkbox) only when that fails:
    `brnr-start-chat-invisible` (sitekey `0x4AAAAAAGiev2WfkBxp922y`) with secret
    `TURNSTILE_SECRET_INVISIBLE`, and `brnr-start-chat` (`0x4AAAAAAGicPkk9NKkHOZTc`, managed) with
    `TURNSTILE_SECRET`. Without them every create is refused 403 CHALLENGE. To rotate:
    `wrangler turnstile widget get <sitekey> --json` gives the secret; pipe it into
    `secret put`, never paste it. Headless browsers don't pass Turnstile, so
    `scripts/smoke-prod.mjs` can't start a chat in production; check a create by hand.
- Rollback by hand: `cd brnr-worker && npx -y wrangler@4.171.0 rollback <version-id> -m "<why>"`
  (code only; the stored chats and the route stay, so read Deploying first).

## Brand site
- Live check: `node scripts/site-live.mjs` (C6): every page and file byte for byte against `brnr-site/dist`,
  every header `_headers` sets, the three 301s. It fails if Cloudflare rewrites a response, for
  example a script injected by JavaScript Detections (Bot Fight Mode; `no-transform` on every
  response stops it), Web Analytics' automatic beacon, or a managed `robots.txt`. If one of those
  shows up, turn that feature off for the zone (owner, dashboard) rather than loosening the check.
- Rollback: `cd brnr-site && npx -y wrangler@4.171.0 rollback -m "<why>"` (the version before the
  live one; `versions list` there lists them).
- Keep `brnr-site/public/sw.js` until at least 2027-06. It removes the old app's service worker
  from browsers that installed the app on brnr. before 2026-12-05, and a browser only meets it
  when that old worker asks for `/sw.js`.

## Production smoke test
- `node scripts/smoke-prod.mjs [base-url]` (default https://chat.brnr.ashwinsathian.com). Two
  headless browsers create a chat, join it, send a message each way and wipe it. It prints one
  line per step and `PASS` or `FAIL <reason>`, never the chat code, and exits 1 on the first
  failed step. Each run creates one real chat, which counts against the daily chat cap and this
  machine's per-IP limit.
- Nothing watches production on a schedule.

## Chat lifecycle
- `SESSION_GRACE_SEC` (600, `brnr-worker/wrangler.jsonc`): a "session" chat ends this long after
  both seats go offline. `DAILY_CHAT_CAP` (40) bounds new chats per UTC day.
- Chats end 24 h after creation whatever happens. The room keeps an end tombstone until 24 h after
  that, so late hellos get "ended", then deletes everything it stored.
- Timers are Durable Object alarms in each room; there is no process to keep alive.

## Protocol ideas (not scheduled)
- Forward secrecy improvement: delete ratchet state after N messages without reply
- Multi-device support: prekey bundles per device, not per participant
