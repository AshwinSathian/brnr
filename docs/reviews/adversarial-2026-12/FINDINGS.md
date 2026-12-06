# Adversarial review, 2026-12-06

Scope: brnr-worker, brnr-web, brnr-site, brnr-contracts, scripts, docs. brnr-mobile excluded (unmaintained).
Four read-only reviews (backend attacks, web client security, web product correctness, infra/supply chain/claims), then fixes.

## Backend
| ID | Sev | Finding | Fix |
|---|---|---|---|
| W1 | Low | Socket upgrade forwarded every header but CF-Connecting-IP to the room (X-Forwarded-For, X-Real-IP, CF-IPCountry, UA) | Room gets URL + Upgrade (+ subprotocol) only |
| W2 | High | Any code holder drains the 55-unit outsider pool (lookups, upgrades); then neither seat can reconnect. Legit reconnects also drain it (~27 per chat) | Seat proven at upgrade (subprotocol) pays from the chat budget; lookup of a full chat is free |
| W3 | High | One IP exhausts DAILY_CHAT_CAP (40) in ~4 min; also fills ReportInbox (500) in ~2 days | Turnstile on create (owner chose 2026-12-06) |
| W4 | Medium | A report spends one of the seat's 3 reports, then can fail 413 (sealed > 64 KiB) | Size bound checked before the room is charged; client copy for 413/429/503 |

## Web client
| ID | Sev | Finding | Fix |
|---|---|---|---|
| C1 | Medium | Sync merge keyed by messageId only: a malicious server swaps who said what | Key by sender + id; keep plaintext only when sender and body match |
| C2 | Medium | Peer reaction with non-string emoji crashes the app (no error boundary) | Validate reactions against REACTION_EMOJIS; root error boundary |
| C3 | Medium | View-once flag is server metadata, not E2EE | Flag carried inside the encrypted plaintext |
| C4 | Low | Link text shown raw (bidi, homoglyph) while href is normalised | Show the normalised URL, strip format chars |
| C5 | Low | Server-supplied nickname shown for the peer | Ignore server nickname fields |
| C6 | Medium | Busy chats run out of reconnects (W2) and the client loops with a wrong toast | W2, plus honest copy |
| C7 | Medium | Daily cap 503 said "Try again in a minute" | Says when new chats open again |
| C8 | Medium | Permanently unreadable messages say "Waiting for keys" | Separate copy |
| C9 | Low | Paste over 1000 chars silently dropped | maxLength |
| C10 | Low | Forced reconnects abort an in-flight handshake (2 upgrades per online event) | Skip while connecting |
| C11 | Low | No pong check: half-open socket shows connected | Drop after a missed pong |

## Infra and claims
| ID | Sev | Finding | Fix |
|---|---|---|---|
| I1 | Medium | Missing /assets/* file served index.html as 200, cached immutable for a year | Worker returns 404 no-store for missing assets |
| I2 | Low | react-router 7.18.4 in advisory range; no `npm audit` gate | Bump; audit gate in check:all |
| I3-I6 | Low | False or stale claims (SECURITY.md deploy scripts, README "no history"/"no server logs"/"anonymous", llms.txt, privacy policy scope) | Reworded; claims test covers README and llms.txt |
| I7 | Low | Two wrangler pins (4.130.0, 4.171.0) | One pin |
| I8 | Info | No CORP on chat. | CORP same-origin |
| I9 | Low | Stale references to the removed stack | Removed |
| I10 | Medium | Local test stack refused every socket: `wrangler dev` rewrote Origin to brnr-worker's route host. web-edge.test.mjs caught it but nothing ran it | Stack drops the route; `e2e-stack.sh real` runs web-edge first |

## Verification (2026-12-06, before deploy)
- `npm run check:all`: worker suites, 520 web unit tests, 134 mocked e2e, Lighthouse, headers, site, licences, `npm audit` gate.
- `bash scripts/e2e-stack.sh real`: web-edge 10/10, 88 real-stack browser tests (1 skipped).
- Turnstile: siteverify called for real in s3-security (always-failing test secret); the passing path was checked in production by hand on 2026-12-06: a chat created in a desktop browser, joined from a phone, messages both ways, then Wipe chat.

Accepted, not fixed: quick exit keeps local chat state by design (ZSEC-2); a malicious server can still delete, end, or fake presence (inherent to a relay).
