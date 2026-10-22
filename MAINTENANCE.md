# BRNR Maintenance Notes

## Monthly
- Update the warrant canary in `brnr-web/src/pages/PrivacyPage.tsx`
  - Find the "Warrant Canary" section and update the month/year
  - Example: "As of June 2026" → "As of July 2026"

## Quarterly  
- Signed prekeys rotate automatically every 7 days (`brnr-contracts/src/e2ee/prekeys.ts`); nothing to do by hand
- Check for a new `@brnr/e2ee` release; import it with `npm run e2ee:update -- X.Y.Z`, then run `npm run check:all`
- Review Redis AOF log size; run `redis-cli BGREWRITEAOF` if large

## Protocol v2 Roadmap
- Forward secrecy improvement: delete ratchet state after N messages without reply
- Multi-device support: prekey bundles per device, not per participant
