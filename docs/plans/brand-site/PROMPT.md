Build and ship the BRNR brand site and move the chat app, following
docs/plans/brand-site/PLAN.md and docs/plans/brand-site/SPEC.md in this repo. Read both in full
before touching anything; they hold the decisions, the content and the checks, and they win over
anything you'd otherwise assume.

By running this prompt I approve the plan, including its four one-way decisions. First, set
`Status: approved`, add `Decided: owner <today>` to each `[one-way]` item, log the approval, and
commit that on the plan's branch.

How to work:
- Use the jig:build skill, one slice at a time, in order: S1, S2, S3, S4. Write each slice's checks
  before its code and see them fail first. Record evidence with `jig verify --slice SX --record`.
  Commit each slice with its `Verified:` line.
- Branch per slice from main (`feat/brand-site-s1` and so on). Never commit to main directly; merge
  by fast-forward after a slice's checks pass, and let the pre-push hook run check:all.
- Run `npm run verify` and `npm run check:all` before calling any slice done.
- Delete, don't deprecate. No new package in package-lock.json. Run Wrangler pinned as
  `npx -y wrangler@4.130.0`, like Lighthouse.
- Don't touch uncommitted work that isn't yours.
- Copy: follow docs/voice.md and the humanizing-writing skill. Every fact on the site must be in
  SPEC.md's fact table or sourced from SECURITY.md; if a source disagrees with the spec, stop and
  ask me rather than pick one.
- Design: follow docs/design-system.md and SPEC.md's Design section. Before closing S1, run the
  loupe skill on all four pages at 390 and 1440 wide in light and dark, fix what applies, and
  log what you declined and why.
- Then run a fresh-context review (the jig-reviewer agent, diff mode) on each slice before merging,
  and fix its Important findings or log why one doesn't apply.

Cloudflare:
- The zone is ashwinsathian.com on my personal account. Workers use static assets only (no
  Worker script), Custom Domains (not routes) for `brnr.ashwinsathian.com` and
  `chat.brnr.ashwinsathian.com`, and `observability.enabled: false`.
- S1 deploys the site to a workers.dev preview only. S2 deploys the app to
  `chat.brnr.ashwinsathian.com` while `brnr.` keeps serving the app from the tunnel. Smoke-test
  `chat.` (C5, C7) before going near `brnr.`.
- Stop before S3's switch and give me the exact list of dashboard and DNS steps from SPEC.md's
  "Owner steps" and the plan, plus the rollback, written into MAINTENANCE.md. Do only the steps
  your credentials allow, tell me which ones are mine, and wait for my "go". After the switch,
  run C6 and C9 from outside and roll back on any failure.
- S4 waits at least seven days after S3. When you reach it early, stop and tell me the date it
  can run.

Report at the end of each slice: what changed, the evidence line, what you couldn't verify
(certificate timing, zone settings, real phones, search console), and the next step. Production
changes are mine to undo, so say exactly what you changed outside the repo.
