# Remediation phase log: BRNR web

One entry per phase, appended by that phase's session (see PLAN-web-loupe-remediation.md, Appendix D).

## Entry template
```
## Phase N — NAME (YYYY-MM-DD, commit <sha>)
**Done:** task list with ✓ / ✗
**Deviations:** what changed vs the plan, why, and the Decision Log rows updated
**AC evidence:** per AC, the command or test and its literal result
**Review findings:** fixed / rejected (with reason)
**Follow-ups:** items pushed to later phases (phase number)
**Production checks:** what was verified live after deploy
```

## Phase −1 — Planning (2026-10-27)
**Done:**
- ✓ loupe review (report.md, evidence.md, landscape.md);
- ✓ plan v1;
- ✓ three adversarial plan reviews (plan-review-*.md);
- ✓ plan v2 with decisions D1–D23.
**Deviations:** n/a
**Follow-ups:**
- Phase 0 must ship the per-IP throttler tracker **before or with** the ttl unit fix. The ttl fix alone makes every limit global.
- Phase 0 must repoint cloudflared at `127.0.0.1` in the same change that binds API and web to `127.0.0.1`.
- Evidence screenshots stay local in `.playwright-mcp/loupe/` (untracked).
