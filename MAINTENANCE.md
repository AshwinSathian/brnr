# BRNR Maintenance Notes

## Monthly
- Update the warrant canary in `brnr-web/src/pages/PrivacyPage.tsx`
  - Find the "Warrant Canary" section and update the month/year
  - Example: "As of June 2026" → "As of July 2026"

## Quarterly  
- Signed prekeys rotate automatically every 7 days (`brnr-contracts/src/e2ee/prekeys.ts`); nothing to do by hand
- Check for a new `brnr-e2ee` release ([changelog](https://github.com/AshwinSathian/brnr-e2ee/blob/main/CHANGELOG.md)); bump the exact version in every workspace that depends on it, run `npm install --ignore-scripts`, then `npm run check:all`

## Operations (Phase R)
- BRNR Redis: `REDISCLI_AUTH=$(awk '$2=="default"{print substr($4,2)}' ~/.brnr/redis/auth.conf) redis-cli -p 6380 ping`.
  It does not persist, so it needs no AOF/RDB care. A restart (or `bash infra/redis/install.sh`) drops every chat.
  `INFO memory` → `used_memory_human` should stay far below 256 MB; at the cap, writes fail rather than evict.
- Releases: `npm -w brnr-web run build` / `npm -w brnr-api run build` build into `brnr-<app>/releases/<stamp>-<sha>/`
  and switch `dist` to it (the newest 5 are kept). The live id is in `/v1/health` (`build`) and in
  `<meta name="brnr-build">` on the web app.
- Rollback: `scripts/rollback.sh web` or `scripts/rollback.sh api` (one release back; pass an id from
  `ls brnr-<app>/releases` to pick one). It does not roll back `node_modules` or `brnr-contracts/dist`.
- Alerts: the PM2 watchdog runs `~/.brnr/brnr-probe.sh` every minute against the public API health
  and web URLs. Three failures in a row post a macOS notification; recovery posts another.

## Protocol v2 Roadmap
- Forward secrecy improvement: delete ratchet state after N messages without reply
- Multi-device support: prekey bundles per device, not per participant

## Chat lifecycle (web remediation, Phase 2)
- Env: `SESSION_GRACE_SEC` (default 600) — a "session" chat ends this long after both seats go
  offline. `JWT_ACCESS_TTL_SEC` (15 min) and `JWT_REFRESH_TTL_SEC` (now 24 h: a refresh 401 mints
  a new burner, so no burner needs to outlive a chat). Device records live 24 h.
- Chats end 24 h after creation whatever happens. `chat:<code>:record` (a HASH) stays until 24 h
  after that, so late hellos get "ended"; seats, nicknames and messages expire with the chat.
- If session chats don't end: `redis-cli ZRANGE brnr:grace 0 -1 WITHSCORES` lists chats waiting
  out their grace (score = deadline, ms). The API sweeps it every 60 s; an overdue entry means
  the API is down or presence thinks someone is still connected.
- Presence and grace timers live in the API process: run one instance.
