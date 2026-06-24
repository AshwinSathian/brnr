# BRNR Maintenance Notes

## Monthly
- Update the warrant canary in `brnr-web/src/pages/PrivacyPage.tsx`
  - Find the "Warrant Canary" section and update the month/year
  - Example: "As of June 2026" → "As of July 2026"

## Quarterly  
- Rotate signed prekeys: update `brnr-web/src/crypto/webE2ee.ts` and the mobile equivalent in `brnr-mobile/src/crypto/e2ee/`
- Review Redis AOF log size; run `redis-cli BGREWRITEAOF` if large

## Protocol v2 Roadmap
- Message padding to bucket boundary (prevents length-based traffic analysis)
- Forward secrecy improvement: delete ratchet state after N messages without reply
- Multi-device support: prekey bundles per device, not per participant
