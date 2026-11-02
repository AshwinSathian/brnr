# BRNR Maintenance Notes

## Monthly
- Update the warrant canary in `brnr-web/src/pages/PrivacyPage.tsx`
  - Find the "Warrant Canary" section and update the month/year
  - Example: "As of June 2026" → "As of July 2026"

## Quarterly  
- Signed prekeys rotate automatically every 7 days (`brnr-contracts/src/e2ee/prekeys.ts`); nothing to do by hand
- Check for a new `brnr-e2ee` release ([changelog](https://github.com/AshwinSathian/brnr-e2ee/blob/main/CHANGELOG.md)); bump the exact version in every workspace that depends on it, run `npm install --ignore-scripts`, then `npm run check:all`
- Review Redis AOF log size; run `redis-cli BGREWRITEAOF` if large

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
