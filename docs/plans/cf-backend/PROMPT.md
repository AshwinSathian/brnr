Replace BRNR's backend with a single Cloudflare Worker and Durable Objects backend, ship it on the
same host, and delete the old one. Follow docs/plans/cf-backend/PLAN.md and its checks.json. Read
both in full before you touch anything. They hold the decisions, the storage rules and the checks,
and they override anything you'd otherwise assume. The plan is approved and locked, and running
this prompt confirms its one-way decisions again. If one of them turns out to be wrong, stop and
ask me. Don't route around it.

There is one version. Don't keep the old API running alongside, don't add a passthrough or a
compatibility layer, and don't wait for a soak. There are no active users. Once production passes
on the new backend, the old one is deleted (S8).

How to work:
- Use the jig:build skill, one slice at a time, in order from S1 to S9. Write each slice's checks
  before its code and watch them fail. Record evidence with `jig verify --slice SX --record`, and
  commit each slice with its `Verified:` line.
- Branch per slice from main (`feat/cf-backend-s1` and so on), except S5 and S6, which share `feat/cf-backend-web` and merge only in S7, right before the web deploy. Never commit to main directly.
  Merge by fast-forward after a slice's checks pass, and let the pre-push hook run check:all.
  Chain git steps with `&&`, never `;`.
- Run `npm run verify` and `npm run check:all` before you call any slice done. A slice that leaves
  check:all red isn't done, even if its own checks pass.
- Delete, don't deprecate. Add no new package to package-lock.json. Run Wrangler pinned as
  `npx -y wrangler@4.171.0`, and generate runtime types with `wrangler types`, not
  `@cloudflare/workers-types`.
- Don't touch uncommitted work that isn't yours. That includes any untracked plan directory
  another session is writing.
- S1 to S4 touch the new workspace, contracts, root workspace files and new scripts, not the web or infra, and can start now. S5 onward waits until
  docs/plans/brand-site S4 is logged done, because both plans edit the same web and infra files.
  Don't release the web from main before S7's cutover: production still runs the old backend.
- Before a slice uses a Workers, Durable Objects or Wrangler API, look it up in Context7 or the
  Cloudflare docs, and note in the slice's Log what you checked. That includes:
  - hibernation, and Cloudflare's idle timeout for WebSockets (it sets the client's ping)
  - alarms
  - `ctx.storage.sql` cursors (`rowsWritten`) and `deleteAll`
  - the Rate Limiting binding
  - service bindings, including WebSockets and headers passing through them
  - `assets.run_worker_first`
  - routes
  - `wrangler types`
  - WebSocket frame size limits
  - the 2026-10-01 rule that a pending outbound call keeps a Durable Object in memory
- Then run a fresh-context review on each slice before you merge it: the jig-reviewer agent, in
  diff mode. Fix its Important findings, or log why one doesn't apply. For S1 to S4 and S6, also
  run the owasp-security skill on the diff.

The storage rule. It matters more than anything else here:
- Durable Objects keep 30 days of point-in-time recovery, deleted rows included, so anything
  written stays for 30 days in effect. The plan's "Blind storage" decision lists everything that
  may be written. Writing anything else is a plan change: stop and ask me.
- Every write goes through `brnr-worker/src/store.ts`. The leak test (C2) and the mutation check
  (C9) must stay green after every slice, not only the slice that adds them.
- Chat codes never go in a URL. Never log a request body, seat secret, chat code or IP. Keep
  `observability` off, and debug with `wrangler tail`, which keeps nothing.

Cost:
- No code path may keep a Durable Object awake: no timers, no `waitUntil`, no outbound call left
  pending, and no `ws.accept()` (use `ctx.acceptWebSocket`). C3 enforces this. If you think you
  need one, stop and ask me.
- Each chat has one stored invocation budget (the plan's Costs decision). Every new room
  invocation path counts against it. Never add one that doesn't, and keep C7's worst cases green.
- Don't add `setWebSocketAutoResponse` or anything else that lets a billed message bypass the
  budget counter. Don't add a binding or product the plan doesn't name: no KV, R2, D1, Queues, Containers or
  Workers Logs.

Worker-to-Worker:
- The app reaches the backend through `brnr-web`'s service binding to `brnr-worker` on its own
  origin. The browser never calls brnr-api. C18 proves it locally and C13/C14 in production. If a
  WebSocket can't cross the binding, follow S6's fallback and tell me.

Cloudflare (S7 and S8):
- The zone is ashwinsathian.com, on account 5e8cabf1f94e15e681dfe58d4164a8ed. Check
  `wrangler whoami` before any deploy, and stop if it shows another account.
- Before you touch production, write into MAINTENANCE.md the owner steps, the cutover order and
  the rollback. Until S8, a failed cutover goes back to the old stack: return the route to
  `brnr-fallback` and run `rollback.sh web` to the pre-cutover release. After S8 it's
  fix-forward, or `wrangler rollback` to an earlier new-stack version. The owner steps are:
  - spending limits for Workers and for Durable Objects, with "Block usage" on, read back after
    they're set
  - `wrangler secret put REPORT_ADMIN_TOKEN`
  - the report key pair, from `node scripts/review-reports.mjs keygen`, kept outside the repo

  Do only the steps your credentials allow. Tell me which ones are mine, and wait for me to say
  they're done.
- Deploy `brnr-worker` with `workers_dev` on, run C20 against the workers.dev URL, then turn
  `workers_dev` off. Stop and wait for my "go".
- On "go", in this order:
  1. Deploy `brnr-fallback` without its route.
  2. Deploy `brnr-worker` with `brnr-api.ashwinsathian.com/*`.
  3. Deploy `brnr-web` with its script and binding.
  4. From outside, run C14, then C13, then `node scripts/web-live.mjs`. C14 goes first because
     C13's rate probe uses up this machine's per-IP limit.

  C13 includes the rate probe that shows the IP crosses the binding; ask me to try one create
  from a phone on cellular in the same minute. If any of them fails, roll back as
  MAINTENANCE.md says and tell me. Don't change DNS.
- When S7 passes, do S8 straight away: delete the old backend from the repo, and write out the
  production steps that are mine (stop the PM2 API and Redis, remove the tunnel's brnr-api
  ingress, delete the `brnr-fallback` Worker). Wait for my "done", then run C16.
- The day after cutover, read the Durable Objects duration and request counts in the dashboard,
  or ask me for them. Log them against the plan's budget.

Copy (S9) follows docs/voice.md and the humanizing-writing skill.
- Every storage claim must match the plan's "Blind storage" decision and SECURITY.md.
- State Cloudflare's 30-day recovery history plainly.
- Don't write "anonymous", "nothing stored" or "zero-knowledge".

Report at the end of each slice:
- what changed
- the evidence line
- what you couldn't verify, such as production hibernation, real rate limits, real phones or the
  dashboard's billing figures
- the next step

Production changes are mine to undo, so say exactly what you changed outside the repo.
