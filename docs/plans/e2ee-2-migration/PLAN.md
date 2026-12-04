# Migrate web, api and contracts to brnr-e2ee 2.0.0

Status: building · Tier: full · Baseline: 464968d · Updated: 2026-12-04
Now: S6 next (adversarial flows and UX states).

## Outcome
Web chats run on brnr-e2ee 2.0.0. The creator puts the invite (commitment, psk) in the link's fragment, and only the joiner founds the chat's one session. Nothing from 1.x remains in web, api or contracts.
Done when:
- `npm run verify` and `npm run check:all` exit 0 on the branch (C20)
- The two-browser e2ee suite passes against the local stack: create, join by link, messages both ways, reload both, safety numbers, report, and bad or missing psk (C14, C15, C16)
- No psk or fragment appears in any HTTP request, WebSocket frame or server log in that suite (C17)
- The 1.x grep guard finds nothing outside the changelog, plans, reviews and brnr-mobile (C19)

## Decisions
- [one-way] Bump brnr-e2ee to 2.0.0 (exact) in brnr-web, brnr-api and brnr-contracts; this pulls @noble/post-quantum 0.7.1. brnr-mobile stays on 1.1.0. Reason: approved by owner in the request. Provenance is checked by `npm audit signatures` in check:all. Decided: owner 2026-12-04
- [one-way] New invite link: `/c#<code>.<ttl>.<commitment>.<psk>`. Both are 43-char base64url, and `.` can't occur in base64url, so splitting stays unambiguous. A link with no invite, an old `#code[.ttl]` link or a bare code parses as `invite: null`. Reason: SPEC §5.3; the fragment never reaches the server. Decided: owner 2026-12-04
- [one-way] Links only. The start-page field and JoinPage refuse a code without an invite before any claim, so seat 2 stays free. "Copy code" becomes "Copy link", and the code stays visible only as the chat's name. Reason: owner, 2026-12-04; a join without an invite can't be founded. Decided: owner 2026-12-04
- [one-way] Wire contract (protocol 3): hello carries `e2eeDevice {deviceId, boxPk}` and `e2eeProtocol: 3`, so old tabs get CLIENT_OUTDATED. Seats bind `boxPk` instead of `signPk`, and the seat JSON records `creator`. Only the creator's seat may publish a bundle. The first publish wins, an identical republish is a no-op and a different one is refused, because the prekey never rotates. The bundle key expires at the chat's end, and the OTP events and pool are deleted. Reason: SPEC §5, §16.4. Mobile is not a client of this protocol until its migration. Decided: owner 2026-12-04
- [one-way] `POST /v1/chats/availability` also returns the creator's public bundle while seat 2 is free. JoinPage runs `verifyBundle` against the commitment before it claims, so a missing psk or a damaged commitment never takes seat 2. A damaged psk still burns seat 2. Each side then shows "They joined but couldn't connect. Start a new chat." after 60 s with no founding or no reply. Reason: owner 2026-12-04. The bundle is public data, and the identity is per chat, so it links nothing. Decided: owner 2026-12-04
- JoinPage claims only after `verifyBundle` returns true on a bundle it holds. If there's no bundle, the check fails or it's slow, it shows "Not ready yet. Try again in a moment." and never claims; the timeout-then-claim fallback is deleted. The creator stores the prekey, publishes the bundle with an ack, and shows the link only after the ack. The fragment stays in the URL until Join, then is replaced with /c, so a reload before Join keeps working. Reason: plan review round 2. Without this, a slow or hostile server makes the joiner claim with an unchecked commitment.
- The two `connect` controls are at-least-once: re-encrypted and resent on every hello until the server acks. This isn't re-founding: a pending initiator attaches the same founding to every message (SPEC §6.3), and the creator drops duplicates. "Couldn't connect" is a notice, not an end: it counts 60 s only while the peer is present and clears when the reply arrives. Reason: plan review round 2. A lost frame would otherwise leave the chat unfounded forever, and an absent creator isn't a failure.
- [one-way] Body cap `MAX_E2EE_BODY_BYTES = 16384`, equal to `LIMITS.MAX_WIRE_BYTES` (asserted in a spec). socket.io (1 MB default) and express (1 MB) already allow it. Reason: SPEC §16.9. Decided: owner 2026-12-04
- [one-way] Old local state is deleted, not migrated. At launch the web sweep deletes every IndexedDB database named `brnr-*` that isn't a current name (`brnr-chat:<dbId>`, `brnr-seats-3`). This needs no 1.x name in code. Reason: parseState rejects 1.x state. Decided: owner 2026-12-04
- One session per chat. The joiner founds it the moment it has the bundle, by sending a hidden `{"_brnrControl":"connect"}`. On accepting, the creator sends the same control (SPEC §8 consumer rule) and then flushes its queued messages. Errors on incoming messages drop that message and are never reported. Reason: SPEC §8; messages the creator wrote while waiting still arrive.
- TOFU pins, `PEER_BLOCKED`, the "identity" refusal (D9) and closeSeat are deleted. The commitment authenticates the creator and psk authenticates the joiner. `verifiedAt` stays as its own kv entry. Reason: 2.0 has no signing keys to pin.
- The creator stores no invite. It rebuilds the invite from its stored prekey with `createInvite` whenever the waiting card needs the link, and once the prekey is deleted the link can't be rebuilt. The joiner keeps the invite in memory until Join, then in the chat's database until it founds, then deletes it. It never goes into history.state: today JoinPage puts the invite there (JoinPage.tsx:30), and browsers persist history.state. Reason: SPEC §16.3; this means fewer copies.
- "Session lost" is a local screen with a Leave button. It shows when the joiner has a seat but no session and no invite, when the creator has no session and no prekey (joined or not), or when parseState fails. Nothing is sent automatically. Reason: SPEC §8, §16.8.
- Reports: stored 1.x reports stay readable to admins unchanged. Reason: the stored record holds only verdicts and plaintext (reports.service.ts `ReportPlaintext`), with no library structure. Only the request DTO type moves to `ReportDisclosure` (v3).
- The server also refuses a body whose `ad.recipientDeviceId` isn't the other seat's id, and refuses any body when there is no other seat. Reason: the v3 AD carries it (SPEC §7.3), and the check is cheap.
- No mutation testing. Reason: Stryker would be a new dependency. Instead, the fragment parser gets a randomized round-trip test written by hand, and the server gets example tables.

## Out of scope
- brnr-mobile. It stays broken (already outside verify, check:all and CI, ci.yml:49) until its own migration. Metro would resolve contracts' brnr-e2ee to mobile's nested 1.1.0.
- A join-token gate on seat 2. A hostile client holding only the code, or a mangled psk, still burns seat 2. Follow-up.
- Merge and deploy. The plan ends with a merge-ready branch. The owner deploys web and api.

## Questions
- None. All five were answered 2026-12-04: links only; accept the seat-2 risk; leave mobile and record why; no live users; bundle before claim.

## Assumptions
- `git status` was clean at start: ChatRail.tsx was committed in cbe5dac, and no modified files were present. The branch is cut from main at 464968d.
- `docs/reviews/`, `PLAN-web-*.md` and `docs/plans/` are historical records, so the grep guard skips them along with CHANGELOG.md and brnr-mobile.
- No SPEC §8 7-day timeout, because a chat lives at most 24 h. Prekey id is always 1, because the identity is per chat (D3).
- Live chats at deploy die. The owner may flush `brnr:*` chat keys at deploy. Old OTP and bundle keys expire within 24 h.
- The two-browser suite needs the local stack (DEVELOPMENT.md:98-143). `gates:web` skips it, so C14-C17 run it explicitly.

## Slices

### S1: Invite fragment format and parser [done]
Goal: `chatLink(code, ttl, invite)` and `parseInvite` implement the new format. Old, partial and bare-code inputs return `invite: null`, never throw, and keep `code` when it's valid. Not wired to the UI yet.
Touch: `brnr-web/src/lib/chatCode.ts`, `brnr-web/src/lib/chatCode.test.ts (new)`, `brnr-web/src/lib/lib.test.ts`
Checks: C1
- Risk: a 43-char field that isn't canonical base64url (bad final char) is accepted. Detect: C1 has a case for a non-canonical tail. Fallback: decode and re-encode, then compare.

### S2: Delete OTP pool and SPK rotation (still on 1.1.0) [done]
Goal: remove OneTimePrekeys events, DTOs, repo, metric and client OTP code. Each chat identity keeps one SPK for its life. Chats still work on 1.x with 3-DH.
Touch: `brnr-api/src/chat/chat.gateway.ts`, `brnr-api/src/chat/chat.gateway.spec.ts`, `brnr-api/src/chat/chat.module.ts`, `brnr-api/src/chat/dto.ts`, `brnr-api/src/chat/dto.spec.ts`, `brnr-api/src/chat/e2ee.ts`, `brnr-api/src/metrics/metrics.service.ts`, `brnr-contracts/src/e2ee/prekeys.ts`, `brnr-contracts/src/ws/chat.types.ts`, `brnr-contracts/src/ws/chat.events.ts`, `brnr-contracts/README.md`, `brnr-web/src/crypto/e2ee/index.ts`, `brnr-web/src/crypto/e2ee/store.ts`, `brnr-web/src/crypto/e2ee/store.test.ts`, `brnr-web/src/crypto/e2ee/adapter.test.ts`, `brnr-web/src/chat/session.ts`, `brnr-web/src/chat/session.test.ts`
Checks: C2, C3
- Risk: a 1.x bundle without an OTP fails somewhere. Detect: C3, the web adapter round trip with no OTP. Fallback: keep the S2 deletions, and fix the caller that assumed `otp`.

### S3: Delete recovery and refresh (still on 1.1.0) [done]
Goal: maintainSession, the session-refresh control, the recovery tracker use, runMaintain and skipTooLarge are gone. The control resend queue stays, because S5's connect controls use it. A failed decrypt only drops that message.
Touch: `brnr-contracts/src/e2ee/session.ts`, `brnr-web/src/crypto/e2ee/index.ts`, `brnr-web/src/crypto/e2ee/adapter.test.ts`, `brnr-web/src/crypto/e2ee/store.test.ts`, `brnr-web/src/chat/session.ts`, `brnr-web/src/chat/session.test.ts`
Checks: C4
- Risk: deleting the control queue also drops reaction sends that share `sendHidden`. Detect: the existing reaction tests in session.test.ts. Fallback: keep `sendHidden` and delete only the recovery callers.

### S4: Server seat and bundle rules (still on 1.1.0) [done]
Goal: seats bind `boxPk` and record `creator`. The bundle key expires at the chat's end (PXAT). Only the creator's seat may publish, first publish wins, and a different republish is refused. The AD recipient check is added.
Touch: `brnr-api/src/chat/seats.repo.ts`, `brnr-api/src/chat/seats.repo.spec.ts`, `brnr-api/src/chat/lua.ts`, `brnr-api/src/chat/chats.service.ts`, `brnr-api/src/chat/chats.controller.spec.ts`, `brnr-api/src/chat/prekey-bundle.repo.ts`, `brnr-api/src/chat/prekey-bundle.repo.spec.ts (new)`, `brnr-api/src/chat/chat.gateway.ts`, `brnr-api/src/chat/chat.gateway.spec.ts`, `brnr-api/src/chat/e2ee.ts`, `brnr-contracts/src/rest/chats.dto.ts`, `brnr-contracts/src/rest/constants.ts`, `brnr-api/src/messages/message-store.service.spec.ts`, `brnr-web/tests/e2e/02-start-page.spec.ts`, `brnr-web/src/api/chats.ts`
Checks: C5, C6
- Risk: until S5, the joiner also needs a bundle on 1.x, so "creator only" breaks chats. Detect: C6. Fallback: S4 keeps both seats publishing, and the creator-only rule moves into S5.
- Risk: the bundle outlives the chat, or dies before it. Detect: C5 asserts the PEXPIRETIME of the bundle key equals chatEndsAt. Fallback: compute the expiry from the chat record inside the upsert.

### S5: The 2.0 bump: protocol 3 end to end [done]
Goal: everything compiles and runs on 2.0.0.
- contracts: `sendText` and `receiveMessage` on v3, with `withSession(e2ee, store, conversationId, fn)`. `acceptSession` uses a preloaded `lookupPrekey`. A brnrAd with recipientDeviceId. Types `Bundle`, `MessageV3` and `ReportDisclosure`. The connect control.
- web: KeyStore v3 store (an atomic putSession that deletes prekeys in the same transaction, navigator.locks), and the new database names and sweep. The creator generates the prekey, bundle and invite before showing the link, and publishes the bundle. The joiner requires the invite, keeps it per the Decisions, founds, then deletes it. Safety numbers v2 from the session, and reports v3. JoinPage and the StartPage field refuse an input with no invite (copy polished in S6), and JoinPage checks the bundle from the availability check before it claims.
- api: parseBundle shape check, seat binding by hello `e2eeDevice`, protocol 3, the 16384 cap, and the reports type.
Touch: `brnr-api/src/chat/chats.controller.ts`, `brnr-api/src/chat/chats.service.ts`, `brnr-contracts/src/rest/chats.dto.ts`, `brnr-web/tests/e2e/helpers.ts`, `brnr-web/tests/e2e/02-start-page.spec.ts`, `brnr-web/tests/e2e/04-routing.spec.ts`, `brnr-web/tests/e2e/07-accessibility.spec.ts`, `brnr-web/tests/e2e/11-render-profile.spec.ts`, `brnr-web/tests/e2e/12-chaos.spec.ts`, `brnr-web/tests/e2e/13-z-logic.spec.ts`, `brnr-web/tests/e2e/14-z-ui.spec.ts`, `brnr-web/tests/e2e/15-overhaul.spec.ts`, `package-lock.json`, `brnr-web/package.json`, `brnr-api/package.json`, `brnr-contracts/package.json`, `brnr-contracts/src/limits.ts`, `brnr-contracts/src/e2ee/session.ts`, `brnr-contracts/src/e2ee/prekeys.ts`, `brnr-contracts/src/e2ee/index.ts`, `brnr-contracts/src/ws/chat.types.ts`, `brnr-contracts/src/ws/chat.events.ts`, `brnr-contracts/src/rest/reports.dto.ts`, `brnr-api/src/chat/e2ee.ts`, `brnr-api/src/chat/e2ee.spec.ts (new)`, `brnr-api/src/chat/chat.gateway.ts`, `brnr-api/src/chat/chat.gateway.spec.ts`, `brnr-api/src/chat/dto.ts`, `brnr-api/src/chat/dto.spec.ts`, `brnr-api/src/chat/reports.service.ts`, `brnr-api/src/chat/chats.controller.spec.ts`, `brnr-api/src/messages/message-store.service.spec.ts`, `brnr-web/src/crypto/e2ee/store.ts`, `brnr-web/src/crypto/e2ee/store.test.ts`, `brnr-web/src/crypto/e2ee/index.ts`, `brnr-web/src/crypto/e2ee/adapter.test.ts`, `brnr-web/src/chat/session.ts`, `brnr-web/src/chat/session.test.ts`, `brnr-web/src/chat/state.ts`, `brnr-web/src/chat/state.test.ts`, `brnr-web/src/lib/refusal.ts`, `brnr-web/src/lib/chatCode.ts`, `brnr-web/src/api/chats.ts`, `brnr-web/src/pages/JoinPage.tsx`, `brnr-web/src/pages/StartPage.tsx`, `brnr-web/src/pages/ChatPage.tsx`, `brnr-web/src/components/chat/CodeCard.tsx`, `brnr-web/src/components/chat/SafetyNumberDialog.tsx`, `brnr-web/src/components/chat/MessageBubble.tsx`, `brnr-web/src/components/chat/logModel.test.ts`, `brnr-web/src/lib/returnList.ts`, `brnr-web/src/lib/lib.test.ts`, `brnr-web/src/App.tsx`, `brnr-web/tests/e2e/08-e2e-flows.spec.ts`, `brnr-web/tests/e2e/09-lifecycle.spec.ts`, `brnr-web/tests/e2e/05-chat-page.spec.ts`, `brnr-contracts/src/rest/constants.ts`, `brnr-api/src/chat/prekey-bundle.repo.ts`, `brnr-api/src/chat/prekey-bundle.repo.spec.ts`, `brnr-web/src/pages/ChatRefusal.tsx`, `brnr-web/src/lib/sendQueue.ts`, `brnr-web/src/lib/openChat.ts`, `docs/plans/e2ee-2-migration/S5-design.md`
Checks: C7, C8, C9, C10, C11, C12, C13, C21, C22
- Risk: the slice is too big for one session. Detect: the Now line doesn't move after one session. Fallback: continue in the next session from the Log. The slice is done only when C21 is green; there is no red commit.
- Risk: an encrypt result is sent before putSession commits, or putSession writes the session without its prekey delete. Detect: C8's crash-injection cases at `put:mid-tx`. Fallback: one readwrite transaction over sessions and prekeys, as today.
- Risk: the creator's ML-KEM keygen on the create path is slow on low-end phones. Detect: C13 times create-to-link in Playwright's mobile-chrome profile with CPU throttled 4x and fails over 1500 ms. Fallback: show the waiting card while the invite builds, and keep the link hidden until it's ready.

### S6: Adversarial flows and UX states [todo]
Goal: session-lost screen, the not-ready JoinPage state, a reload before Join, a creator offline for over 60 s who then founds, a second real joiner who still joins after a wrong-commitment attempt, an absent bundle that leads to no claim, "couldn't connect" states with their 60 s timers, "Copy link" and links-only copy. A missing psk is refused before the claim, and a real joiner can then still join. A wrong commitment is refused by the joiner before it sends anything. A wrong psk leaves the creator not ended, keeps its prekey, and it shows "Joined, connecting…". No psk leaks anywhere. Loupe review of the JoinPage, waiting card, session-lost and safety screens.
Touch: `brnr-web/tests/e2e/16-e2ee-v3.spec.ts (new)`, `brnr-web/src/pages/JoinPage.tsx`, `brnr-web/src/components/chat/CodeCard.tsx`, `brnr-web/src/components/chat/ChatHeader.tsx`, `brnr-web/src/pages/ChatPage.tsx`, `brnr-web/src/chat/session.ts`, `brnr-web/src/chat/state.ts`
Checks: C14, C15, C16, C17, C18
- Risk: the leak test misses WebSocket frames. Detect: C17 also fails on a planted psk in a test-only frame. Fallback: record frames with CDP `Network.webSocketFrameSent`.

### S7: Docs, citations, guard, bench [todo]
Goal:
- README, SECURITY.md (protocol 3, invite model, no TOFU) and docs/external-security-audit-scope.md are updated.
- SECURITY.md records the accepted limit: on web, whoever serves the JS can read the fragment and the invite (SPEC §18), and a link visited in full can stay in the browser's global history.
- Code comments cite 2.0 SPEC sections.
- The CI comment records why mobile is excluded.
- scripts/hermes-bench is ported to 2.0, timing ML-KEM keygen, encaps and decaps.
- The grep guard runs in check:all, with patterns `getSpk getOtp OneTimePrekey handshakeDigest RecoveryTracker session-refresh brnr-e2ee-v2 signPk maintainSession PublishedDeviceBundle MessageV2 DeviceBundleV2 ReportDisclosureV1 E2EE_SPK_UNKNOWN 'SPEC §19\.'` and a self-test that plants one pattern and expects exit 1.
- SECURITY.md records the read-receipt oracle: MessageSeen/MessageBurn follow only a successful decrypt. Every event sent after a decrypt is listed in the audit scope.
Touch: `README.md`, `SECURITY.md`, `docs/external-security-audit-scope.md`, `docs/e2ee-hermes-timing.md`, `MAINTENANCE.md`, `.github/workflows/ci.yml`, `package.json`, `scripts/e2ee-1x-guard.sh (new)`, `scripts/hermes-bench/bench.mjs`, `brnr-contracts/src/e2ee/session.ts`, `brnr-contracts/src/limits.ts`, `brnr-contracts/src/ws/chat.types.ts`, `brnr-api/src/chat/e2ee.ts`, `brnr-api/src/chat/chat.gateway.ts`, `brnr-web/src/crypto/e2ee/index.ts`, `brnr-web/src/crypto/e2ee/store.ts`, `brnr-web/src/chat/session.ts`
Checks: C19, C20
- Risk: a stale "SPEC §19.x" stays (2.0 has no §19.x rules). Detect: C19 also greps `SPEC §19\.`. Fallback: map each one through SPEC §16 by hand.

## Log
- 2026-12-04: Plan started at 464968d.
- 2026-12-04: Survey done (library 2.0.0 tarball, SPEC/THREATMODEL/CHANGELOG at v2.0.0, contracts/api/web e2ee paths, mobile coupling, size caps). Owner answered 4 questions: links only; accept seat-2 risk; leave mobile, record why; no live users, so the plan ends at a merge-ready branch.
- 2026-12-04: jig-reviewer plan round 1 (fix first, 3 Important, 3 Nit). All six applied. S5 Touch now lists every `/c#` e2e spec, with its own verify/check:all gate (C21). Session-lost screen and links-only copy moved to S6. Owner chose bundle-before-claim with 60 s couldn't-connect states. Creator session-lost holds before a join too. The recipient check is unconditional. The sweep has a named case (C22).
- 2026-12-04: Owner approved the plan, asked for adversarial review, and delegated every remaining decision to the agent.
- 2026-12-04: Plan review round 2 (adversarial): 3 Important, 3 Nit, all decided by the agent under the owner's delegation. JoinPage claims only on a verified bundle, the creator publishes with an ack before showing the link, and the fragment stays until Join. The connect controls are at-least-once. Couldn't-connect is a non-terminal notice counted only while the peer is present. The guard's patterns and self-test are now in the plan, and the receipt oracle goes in SECURITY.md. S3 keeps `sendHidden` and the control queue for S5's connect controls.
- 2026-12-04 14:09: jig verify S1: C1 pass
- 2026-12-04: S1 done. chatLink takes an optional invite and writes `#code.ttl.commitment.psk`. parseInvite returns `invite: null` for old, cut, non-canonical or damaged links, never throws, and trims whitespace and trailing punctuation. No caller passes an invite yet; S5 wires it. jig:review was skipped for S1 (one pure function, 26 cases plus a 500-link randomized round trip); the full review covers it with S2.
- 2026-12-04 14:20: jig verify S2: C2 pass; C3 pass
- 2026-12-04: S2 done (also deleted brnr-api/src/chat/one-time-prekey.repo.ts and its spec, removed from Touch so lint passes): 973 lines deleted, 154 added. The OTP pool, events, metric and SPK rotation are gone, and each chat identity has one SPK (id 1). 1.1.0's KeyStore type still needs getOtp/deleteOtp, so they are stubs in WebKeyStore until S5. check:all passed: 147 api tests, 475 web, 123 Playwright, Lighthouse 100. Left for S3: SPK_ROTATION_MS and SPK_RETENTION_MS in session.ts. Left for S5: one gateway spec still calls generateOneTimePrekeys.
- 2026-12-04 14:28: jig verify S3: C4 pass
- 2026-12-04: S3 done. maintainSession, the refresh control, the recovery-signal recording, `live` and the SPK timers are gone. A failed decrypt now writes nothing and sends nothing, pinned by tests in adapter, store and session. isControlMessage matches any `{"_brnrControl":"…"}`. The control queue and sendHidden stay, without a producer until S5. This commit also has the S1+S2 review's one Nit: the comment now says 2 spare bits, not 4 (review verdict: ready). check:all passed: 147 api tests, 474 web, 123 Playwright.
- 2026-12-04 14:44: jig verify S4: C5 pass; C6 pass
- 2026-12-04: S4 done. Seats bind boxPk, and CREATE_CHAT marks `creator: true`. A legacy seat with no boxPk gets SEAT_MISMATCH. The bundle key expires at chatEndsAt (PXAT). First publish wins, an identical republish is a no-op, and a different one is refused. The AD recipient check moved to S5, because 1.x suite-v1 AD has no recipient. Added to Touch: constants.ts (SIGN_PK_REGEX renamed BOX_PK_REGEX), message-store.service.spec.ts and 02-start-page.spec.ts. check:all passed: 154 api tests, 474 web, 123 Playwright.
- 2026-12-04: Changed S5 by design note (S5-design.md). The joiner gets the verified bundle from the availability check, so S5 deletes PrekeyBundleRequest/Response and the waiter instead of keeping them. Nothing would call them.
- 2026-12-04 15:59: jig verify S5: C7 pass; C8 pass; C9 pass; C10 pass; C11 pass; C12 FAIL (exit 1 (expected 0): 1 skipped); C13 FAIL (exit 1 (expected 0): [mobile-chrome] › tests/e2e/09-lifecycle.spec.ts:805:1 › create to link: Start gives a usable invite link within 1500 ms on a 4x-throttled phone); C21 pass; C22 pass
- 2026-12-04 16:09: jig verify S5: C7 pass; C8 pass; C9 pass; C10 pass; C11 pass; C12 pass; C13 pass; C21 pass; C22 pass
- 2026-12-04: S5 Touch extended: constants.ts (BOX_PK_REGEX canonical), prekey-bundle.repo(.spec) (waiter removed), ChatRefusal.tsx (session_lost copy), sendQueue.ts and openChat.ts (dead code), 05-chat-page.spec.ts (stale seats DB name), S5-design.md.
- 2026-12-04: S5 review round 1 (jig-reviewer, verdict fix first): 1 Important, 3 Nits, all fixed. JoinPage now lets a late availability answer land after the 1.5 s not-ready notice (a slow network could never reach Join), and a 429 shows its own busy line. A lost session now ends the seat locally so the chat leaves the Return list. The creator re-sends its connect once per run after accepting, so a reload between accept and ack can't leave the joiner pending. New tests in session.test.ts and 04-routing.spec.ts fail without the fixes.
- 2026-12-04 16:33: jig verify S5: C7 pass; C8 pass; C9 pass; C10 pass; C11 pass; C12 FAIL (exit 1 (expected 0): 27 passed (6.3m)); C13 pass; C21 pass; C22 pass
- 2026-12-04 17:04: jig verify S5: C7 pass; C8 pass; C9 pass; C10 pass; C11 pass; C12 pass; C13 pass; C21 pass; C22 pass
- 2026-12-04: C12 failed once after the review fixes (27 of 28 passed; the failing test's name wasn't kept), then passed in 4 straight runs on the same tree. The failing run began right after the stack started, so a cold stack is the likely cause, not confirmed. Watch C12 in S6.
