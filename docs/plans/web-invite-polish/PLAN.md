# Web polish after the invite-link cutover

Status: shipped · Tier: brief · Baseline: 272c19d · Updated: 2026-12-04
Now: shipped.

## Outcome
After the move to invite links, no web screen asks people to use a code, and a chat that can't connect stops offering actions that can never work. A loupe review and a design review of main 272c19d found both problems; this plan fixes the ones worth fixing now and records the rest.
Done when:
- `npm run verify && npm run check:all` exits 0
- `E2E_LOCAL_STACK=1 npm -w brnr-web exec -- playwright test tests/e2e/16-e2ee-v3.spec.ts tests/e2e/09-lifecycle.spec.ts --project=chromium` exits 0, and the 16 spec also passes on `--project=webkit`
- `node scripts/smoke-prod.mjs` prints PASS after the web deploy

## Decisions
- The waiting card leads with the link. Its h2 is "Send this link to one person" (the region's name), followed by Share link (the only ember element), Copy link and Show QR code. The seat line becomes "Whoever opens it first gets the seat. The code on its own won't let them in." The code moves to the last line in plain ink: "They'll see the code <code>." Reason: both reviews found people would read the code aloud and it can't join. The design review's version keeps the code for checking that the right link arrived, which loupe's (delete it) loses.
- When the chat can't connect (`state.stuck`), the composer is disabled with the placeholder "This chat can't connect", the joined row hides Compare safety numbers and the hidden-message count, and the fuse cools as it does for contactLeft. View once disarms with the composer, and if the field had focus the banner takes it. Compare safety numbers in the joined row shows only when the header's `canCompare` is true. Reason: both reviews; those actions can never work there.
- Share in the header shows only once the link exists (`canShare = !peer && !!inviteLink`), labelled "Share link". Reason: loupe P1-3; before the ack it did nothing.
- Copy: "Link used. No one else can join."; not found is "This chat doesn't exist." / "It may have ended. Ask whoever sent the link for a new one."; a pasted bare code is "A code on its own can't join. Ask them to send the whole link."; docs/voice.md says link, not code. Reason: the person holds a link, not a code.
- The paste field drops the mono face and gets `inputMode="url"` but stays `type="text"`. Reason: `type="url"` would make the browser block a pasted bare code with its own tooltip before our message can explain it.
- The couldn't-connect banner aligns to the start, so its icon never sits alone on a line at 390. The joined row loses its `border-block`, keeping the Today separator. The join page's facts align to the start at most 20rem wide, and Join is full width at 390. Reason: design review P1/P2/P3.
- The burn ring at step 0 draws as a solid pie rather than a hollow ring. Reason: a hollow circle next to ✓✓ reads as "sending" in other chat apps.
- "Notifications are off" shows on the waiting card only after this tab asked. Report starts with no category, and Send is disabled until one is chosen, with a line under the categories saying so. Report stays in the rail and the ⋮ menu before anyone joins: its dialog already says there is nothing to report yet. Rejected: hiding it there, because mocked chats never get a peer and the axe and focus checks on the Report dialog would go. Reason: loupe P3; small, and each removes noise or a wrong default.
- The header and the join page keep the chat code. Reason: the waiting card now says "They'll see the code X", so the code is how both people check they hold the same chat; the nickname already shows as "Says they're …". Rejected: loupe P2-7's nickname or "Burner chat" in its place.
- The couldn't-connect wait stays 60 s, with a comment giving the reason. Reason: a handshake took 0.2 s unthrottled, 2.3–2.8 s on fast 3G and about 6.8 s on slow 3G, but a creator who switches apps to send the link stays online with a frozen tab for up to 45 s (socket.io ping 25 s + timeout 20 s). A 20 s wait would raise false alarms. Rejected: 20 s.
- The ended screens keep their icons; the wiped and blocked titles end with a period like the others. Reason: the icons tell the refusals apart at a glance, and the cooling flame is brand. Rejected: redrawing them without icons.
- In the safety dialog "They match. Mark verified." is the one primary button, Show QR and Scan are secondary, and Copy is a text button. Reason: marking verified is the decision the dialog exists for; before, Show QR or Scan could be primary and Copy outweighed both.
- keyStatus reads the session, the prekey and the pending invite in one IndexedDB transaction. Reason: separate reads could straddle the accept's commit (session read before it, prekey read after it deleted the prekey), so a reopened creator saw "This chat can't continue here" on WebKit.
- Deploy is web only: `npm run build:contracts && npm -w brnr-web run build`, no API restart. Reason: nothing here touches brnr-api.

## Out of scope
- Mobile: it is still on brnr-e2ee 1.1.0 and gets its own plan.

## Questions
- None.

## Assumptions
- The owner delegated the decisions and asked to ship web; no gate is applied.

## Slices

### S1: Invite-first copy, honest stuck state, and the small fixes [done]
Goal: every decision above is in the web app, with e2e and unit coverage of the waiting card, the stuck state, Share, the copy and the report default.
Touch: `brnr-web/src/components/chat/CodeCard.tsx`, `brnr-web/src/components/chat/JoinedRow.tsx`, `brnr-web/src/components/chat/ChatHeader.tsx`, `brnr-web/src/components/chat/ChatRail.tsx`, `brnr-web/src/components/chat/Composer.tsx`, `brnr-web/src/components/chat/MessageList.tsx`, `brnr-web/src/components/chat/MessageBubble.tsx`, `brnr-web/src/components/ReportModal.tsx`, `brnr-web/src/pages/ChatPage.tsx`, `brnr-web/src/pages/JoinPage.tsx`, `brnr-web/src/pages/StartPage.tsx`, `brnr-web/src/pages/ChatRefusal.tsx`, `brnr-web/src/components/chat/SafetyNumberDialog.tsx`, `brnr-web/src/chat/session.ts`, `brnr-web/src/crypto/e2ee/index.ts`, `brnr-web/src/crypto/e2ee/store.ts`, `brnr-web/src/crypto/e2ee/adapter.test.ts`, `brnr-web/src/components/ui/RadioGroup.tsx`, `brnr-web/tests/e2e/02-start-page.spec.ts`, `brnr-web/tests/e2e/05-chat-page.spec.ts`, `brnr-web/tests/e2e/12-chaos.spec.ts`, `brnr-web/tests/e2e/14-z-ui.spec.ts`, `brnr-web/tests/e2e/15-overhaul.spec.ts`, `brnr-web/src/ui.css`, `docs/voice.md`, `docs/design-system.md`, `brnr-web/tests/e2e/helpers.ts`, `brnr-web/tests/e2e/16-e2ee-v3.spec.ts`, `brnr-web/tests/e2e/09-lifecycle.spec.ts`, `scripts/smoke-prod.mjs`
Checks: `npm run verify && npm run check:all`, `E2E_LOCAL_STACK=1 npm -w brnr-web exec -- playwright test tests/e2e/16-e2ee-v3.spec.ts tests/e2e/09-lifecycle.spec.ts --project=chromium`, `E2E_LOCAL_STACK=1 npm -w brnr-web exec -- playwright test tests/e2e/16-e2ee-v3.spec.ts --project=webkit --repeat-each=3`
- Risk: renaming the "Your code" region breaks every e2e that copies a link, and the smoke script. Detect: the real-stack specs and smoke fail to find the region. Fallback: update every caller in the same slice (grep "Your code").

## Log
- 2026-12-04: Plan started at 272c19d.
- 2026-12-04: Loupe review (no P0; 3 P1) and design review (3 P1) of main 272c19d merged into these decisions; approved by agent under the owner's delegation; no gate applied.
- 2026-12-04 20:14: jig verify S1: C1 FAIL (exit 1 (expected 0): FAIL Command failed: npx -y lighthouse@13.6.0 http://127.0.0.1:64950/ --quiet --chrome-flags=--headless=new --output=json --output-path=/var/folders/n8/9qkpvxss317371cnd1f8v1fm0000gn/T/brnr-gates-Z2va); C2 pass
- 2026-12-04 20:19: jig verify S1: C1 pass. checks changed since the last record: C1 (timeout_s), C2 (timeout_s)
- 2026-12-04: The three deferred items were decided under the owner's delegation (header code kept, 60 s kept after measuring, icons kept with title periods, safety dialog hierarchy fixed). Touch gains SafetyNumberDialog.tsx and session.ts for them.
- 2026-12-04: WebKit failed 1 of 8 in "creator offline": keyStatus's separate reads straddled the accept's commit and read "lost". A unit test that commits the accept between the reads fails on the old code and passes with a single-transaction snapshot. Touch gains the three e2ee files.
- 2026-12-04: Diff review (fix first: no checks on this tree; four nits). Fixed: Report's rail gate is dropped rather than copied to the ⋮ menu (see Decisions); Send report says why it is off; View once disarms and focus moves to the stuck banner when the composer turns off. Touch gains RadioGroup.tsx and the e2e specs whose copy or labels changed.
- 2026-12-04 20:53: jig verify S1: C1 pass; C2 pass; C3 pass
- 2026-12-04: S1 done. The waiting card leads with the link, a chat that can't connect stops offering what can't work, the copy talks about links, and keyStatus reads its three stores in one transaction so a reopened creator is never wrongly told the chat is lost.
- 2026-12-04: Merged to main (84c9273) and deployed web only: release 20261204T152844-84c9273 is live; `node scripts/smoke-prod.mjs` PASS. Status shipped.
