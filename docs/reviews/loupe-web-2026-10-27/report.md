# BRNR web — loupe adversarial review (2026-10-27)

## 1. Summary

**What was reviewed.** The whole web app (`brnr-web`), live at localhost:4174 (the production build, talking to the production API).
- Driven with up to four browser contexts at once: creator, joiner, third person, and a reopened tab.
- Measured, and checked against source and API code.
- Mobile was out of scope at the owner's request.

**Verdict.** The identity layer (ember palette, burner voice) is real, but the app is not ready to be the trustworthy burner chat it promises.
- Four flows break in normal use:
  - after about 15 minutes the chat can't reconnect;
  - reopening the tab locks you out of your own chat;
  - unsent and "session" messages get silently deleted;
  - reloading the page turns history unreadable.
- Primary text contrast fails AA throughout.

**Do first.**
- Fix the seat and session lifecycle (Rework A, plus findings 1–4). Without it nothing else matters, because a chat dies at the first reconnect.
- Then the colour-role tokens (Rework C). They clear 4 of the contrast Blockers in one mechanical pass.

**Assumptions** (no `.loupe.md` exists yet; the draft is in EVIDENCE.md):
- `release_stage: release`, because the web app is publicly live.
- `register: expressive`, but trust-critical.
- `audience: occasional-public`.
- `voice` = docs/voice.md.
- Spelling is American, as inferred from the strings.
- Motion: serious tone, relaxed pace.

**Run notes.**
- **Tools:** Playwright MCP, loupe `measure-runner.js` (390/820/1440 × light/dark × reduced motion) on onboarding, start and chat, and `contrast.py` for every proposed colour.
- **Evidence** is in `.playwright-mcp/loupe/`: 50+ screenshots, EVIDENCE.md, LANDSCAPE.md, PASS-A/C/D.md and DRAFT.md. Add `.playwright-mcp/` to `.gitignore`; it isn't ignored today.
- **Side effects:**
  - Created about 4 test chats on the production API; one was wiped.
  - Used `setOffline`, forced-colors and prefers-contrast emulation, DOM text stress and `dir=rtl` on throwaway pages, all undone.
  - No report was submitted and no chat was blocked.
- **Measurement summary:**
  - Contrast fails on every screen: Start has 11 of 14 text runs failing in dark; Chat has 16 of 25.
  - Minimum font size is 11px.
  - Targets: onboarding dots are 8×44 with spacing failing; the header emoji button is 87×13; burn and send are 36 and 35px.
  - A reduced-motion rule exists.
  - Physical vs logical CSS properties: 11 to 0.
  - Root font size at 200% changes nothing.
- **Process:** a landscape study (Signal, SimpleX, Telegram secret chats, Session, Privnote/Wormhole), four pass subagents, and one fresh red-team subagent.

## 2. Findings

| # | Finding | Where | Impact | Apple | Fix |
|---|---|---|---|---|---|
| 1 | Chat can't reconnect after the access token expires (15 min default). The socket hello is sent with the stale persisted token, the server replies `UNAUTHENTICATED`, and the header stays "Disconnected". The toast says "Reload the page to keep going", but reload re-uses the same stale token, so it never recovers. **Verified live.** | useChatSession hello; api/client.ts:11-34,75-84 (refresh only on REST 401); api/auth.ts ensureAuth (persisted path never refreshes); env JWT_ACCESS_TTL_SEC=900 | Blocker | Taste (task can't complete) | Refresh before every socket hello when the access token is within 60 s of expiry, and on `UNAUTHENTICATED` refresh and retry once. Show "Reconnecting…" rather than "Disconnected". Remove the "Reload" advice. |
| 2 | Reopening your own chat locks you out. B joins, closes the tab and opens the link again, then gets "This chat already has 2 people. Start a new one." twice, for up to 24h. Burner tokens are per-tab (sessionStorage), so the server counts a new userId. **Verified live** (reopen-lockout-390.png). | chat.gateway.ts:619-633; api/client.ts:13-25; chat.gateway.spec.ts:753 (only a 1-entry roster tested) | Blocker | Taste | Let a rejoin through when the roster holds this participant *and* the hello proves the pinned identity key. Copy: "This chat is open in another tab." See Rework A. |
| 3 | Messages typed while alone are marked "Not sent", never retried after the contact joins, then silently deleted at the next resync. | useChatSession.ts:487-493 (sync replaces list), 392-396 (retries inbound only), 706-724 | Blocker | SHOULD (Agency: no lost input) | Merge, never replace, on ServerHello. Keep failed bubbles, each with Retry and Delete, or queue them and send on join (Q4). |
| 4 | "This session" chats delete every message whenever the room hits 0 sockets: a wifi change, laptop sleep, or a backgrounded phone tab while the contact is away. The client then silently empties on resync. Copy promises "Gone when you both leave". Code-traced; not reproduced live. | chat.gateway.ts:207-221,255-269; message-store.service.ts:156-170; useChatSession.ts:487 | Blocker (data loss) | Taste | Expire only on an explicit Leave by the last person, or after a grace period (Q2). The client merge rule from #3. |
| 5 | White on #FF5C3A is 3.07:1 on every primary CTA, every sent bubble, and the boot "Try again" and update "Reload" buttons. Hover drops it to 2.92. | Button.tsx:30,88; MessageBubble.tsx:170; App.tsx:116,217; StartPage.tsx:572; Composer.tsx:284 | Blocker | Web (1.4.3) | Add a `--on-accent` token: dark #0D0B0A (6.40:1), light #FFFFFF on #C94021 (4.95:1). |
| 6 | Muted text fails in both themes. Dark #7A6055 is 3.06–3.40:1; light #8C6255 is 3.95–4.46:1, at 11–13px. design-system.md sets "≥3:1" as the bar for muted. | index.css:16,97; docs/design-system.md:44,283 | Blocker | Web (1.4.3) | Dark #A08578 (5.16–5.72:1); light #74554A (5.02–6.18:1). Fix the doc to 4.5:1 for text and add the pairs to the contrast test. |
| 7 | "Not sent" bubble: red label on ember at 0.6 opacity is 1.13:1, and the text is 2.48:1. | MessageBubble.tsx:282,308-322 | Blocker | Web (1.4.3) | Use an outline bubble (dashed `--danger`, text-primary), with "Not sent · Retry" below it on the page background (5.54:1). |
| 8 | Dark-only literals break light theme. Read ticks and the own "Burn after reading" label are white-alpha, about 1.0:1 in light. Selected TTL is 3.72:1, "Copy invite link" 3.80:1, the amber banners 2.70:1, and "Connecting…" 2.94:1. | MessageBubble.tsx:68-81,257; StartPage.tsx:458-461,521-525; ChatPage.tsx:521-524,561-564; ChatHeader.tsx:40,248 | Blocker | Web (1.4.3/1.4.11) | Add tokens:<br>• `--accent-text`: light #A8361B (4.92:1)<br>• `--warning`: light #9A4F05 (5.08:1)<br>• ticks on `--text-muted`<br>Show tick states by shape (clock / check / double-check). See Rework C. |
| 9 | Message actions (react, copy, Delete for both, Report this message) open only on right-click or a 500ms long-press, on a non-focusable div. Keyboard users can't reach either of the two features just shipped. | MessageBubble.tsx:173-205 | Blocker | Web (2.1.1) | Add a focusable bubble plus a "Message actions" button, shown on hover and focus. Shift+F10 and the Menu key also open it. |
| 10 | The message list has no list or log semantics. Sender is shown only by position and colour, receipts are aria-hidden SVGs, and new messages, typing and "contact joined" are not announced. | ChatPage.tsx:608-650; MessageBubble.tsx:53-85; TypingIndicator.tsx:23 | Blocker | Web (1.3.1, 4.1.3) | Use `<ol role="log" aria-live="polite">` with hidden "You:" / "Your contact:" prefixes and "Sent" / "Read" / "Not sent" text, and one status region for typing and joined. |
| 11 | The selected state of the timer, theme and report-category pickers isn't exposed; they are plain buttons, and the timer picker is 4 tab stops. | StartPage.tsx:448-474; SettingsDrawer.tsx:214-240; ReportModal.tsx:121-135 | Blocker | Web (4.1.2) | Use a native radio group in a `fieldset` with a `legend`. |
| 12 | Sound and Read-receipt switches: focus is invisible (the input is opacity 0), and a duplicate `role=switch` span means two controls are announced. | Toggle.tsx:64-76 | Blocker | Web (2.4.7) | Put `role=switch` on the input and outline the track on `:focus-visible`. |
| 13 | Code status and errors on Start ("Checking…", "Available", "Chat full", format errors) aren't live and aren't linked to the input. | StartPage.tsx:648-666 | Blocker | Web (4.1.3) | Use `role=status` / `role=alert`, plus `aria-describedby` and `aria-invalid`. |
| 14 | Onboarding page dots are drawn as 8×44 bars with no spacing (2.5.8 fails); inactive dots are 1.25:1. | OnboardingPage.tsx:321-348 | Blocker | Web (2.5.8) | Use a transparent 44×44 button around an 8px dot, with `aria-current="step"`. |
| 15 | "Your chat is ready" leaves after a fixed 5 s. The text never counts down, the timer restarts on a TTL change, and it pulls the user away mid-share. | StartPage.tsx:241-249,585-586 | Blocker | Web (2.2.1, F41) | Remove the auto-navigation. Rework B removes the card altogether. |
| 16 | The Settings "Sound effects" switch says "Sounds for new messages and chat events", but no audio code exists. This is a dead control in a live build. | SettingsDrawer.tsx:251-252 (soundEnabled is stored, never read) | Blocker | Web | Remove the row until sounds exist (Q). |
| 17 | **Safety emoji can match while the safety numbers differ.** The header and modal emoji are groups 1–6 mod 32, which is 30 bits of one person's half. A man-in-the-middle needs about 2^15–2^16 key derivations to make both sides' emoji identical. The modal says the emoji are "a quick shorthand for the same number"; onboarding teaches them as "your identity"; the header shows only emoji, at 11px. **Top security issue.** It isn't on the deceptive-pattern list, so it is rated Major. | safetyCode.ts; ChatHeader.tsx:296-320,474-478; OnboardingPage.tsx:290; e2ee computeSafetyNumber | Major | Research | Remove emoji as a way to verify (any ~30-bit shorthand can be ground). The header becomes a "Not verified / Verified" text chip that opens the digits. Copy: "Compare all 12 groups." Drop the onboarding "identity emoji" screen. |
| 18 | The identity-changed banner offers one-tap "I've checked, resume" at equal weight to Verify, styled like the routine "Made new keys" strip. | ChatPage.tsx:550-605 | Major | SHOULD (Responsibility) | Use danger styling and make "Check safety number" primary. Resume only inside the dialog, after the number is shown: "Resume without checking". |
| 19 | Two safety-number dialogs with different copy, and no "verified" state anywhere. | ChatHeader.tsx:448-505; ChatPage.tsx:851-911 | Major | SHOULD (Familiarity) | One dialog with "We compared — mark verified", which lapses on a key change. |
| 20 | A mistyped or unknown code shows green "Available", and Join silently creates a new empty chat. Any a–z0–9 string works, so vanity codes are guessable. | StartPage.tsx:326-338; chats.controller.ts:58-61 | Major | SHOULD (Feedback) | A join never creates. Copy: "No chat with that code. Check it with your contact." Generated codes only (Q3). |
| 21 | Opening `/c/<code>` takes seat 2 on page load, with no tap. A JS-running link previewer or safe-links scanner could take the friend's seat (fetcher behaviour unverified; the mechanism is verified). | App.tsx:158-165; chat.gateway.ts:646; chat-roster.repo.ts | Major | Taste | `/c/` becomes a one-tap "Join chat" page, and the creator is told when the seat fills. |
| 22 | No room phase. "Connected" with a green dot while alone; the joiner, and both people once present, see "Send this code to one person. Nothing can be sent until they join."; there is no event when the contact leaves. | ChatHeader.tsx:39-44,135; EmptyState.tsx:51-56 | Major | SHOULD (Agency: status) | Add phases (waiting / paired / contact away / ended). Copy: "Waiting for your contact" → "You're both here." See Rework B. |
| 23 | While alone, the composer and quick replies stay live. Failed bubbles show ✓. The code card disappears once any bubble exists. The toast promises "Waiting for your contact's keys". | ChatPage.tsx:118,621,686; EmptyState.tsx:60-105 | Major | SHOULD (Familiarity) | Pin the code card until they join. Composer: "You can send once they join" (or queue, Q4). Hide quick replies. |
| 24 | A third person reaches a fake chat screen: the creator's empty state, a composer, and two identical "already has 2 people" toasts, with no button. Members aren't told someone tried. | App.tsx:158-165; useChatSession.ts:614-616 | Major | SHOULD (Feedback) | Add a full-screen refusal page, "This chat already has two people", with a "Start a new chat" button. |
| 25 | After a reload, history becomes "Can't read this yet. Waiting for keys…" forever (verified, reload-creator-390.png). The update banner's "Reload" gives no warning. The offline banner promises "BRNR picks up where it left off". | useChatSession.ts:206,308-310; MessageBubble.tsx:287-299; App.tsx:205-214; ConnectivityBanner.tsx:5 | Major | Taste (voice.md: copy must not promise what code doesn't do) | Copy: "Sent before this tab reloaded. This browser can't show it again." Defer the update prompt during a chat, or warn "Reloading clears messages on screen" (Q8). |
| 26 | Panic wipe can fail while saying it worked. Offline it does nothing but the dialog closes; success shows without a server acknowledgement; "deleted from both devices" is false for a contact's offline tab, which reconnects to a generic error and keeps the messages. | ChatPage.tsx:765; useChatSession.ts:614-616,787-796; chat.gateway.ts:960-981 | Major | SHOULD (Feedback) | Wait for the server acknowledgement. Offline: "Can't reach BRNR. Wiping needs a connection." Handle CHAT_WIPED on reconnect. Copy: "from our server and any open BRNR tab". |
| 27 | Wipe and Block take 4 actions. The same button relabels in place ("Wipe chat" → "Yes, wipe it for both"), so a double-click wipes. The contact isn't told who wiped. | ChatPage.tsx:257-272,300-321,777-839 | Major | Web (destructive confirm not under the click point) | One confirm, away from the trigger, or hold-to-wipe (Q6). "Your contact wiped this chat." |
| 28 | Copy claims more than the code does:<br>• Expired messages stay visible in an open tab (no client expiry; optimistic `ttlSec` hard-coded 86400), while the header says "Each message burns 1 hour after it's sent".<br>• Burn after reading fires 2 s after render, seen or not, and the copy says "burns soon".<br>• Privacy says "No … name. Ever." but collects a nickname and a UA-derived device name.<br>• "Only you and your contact can read… We can't" sits beside a report flow that sends decrypted text. | useChatSession.ts:697; MessageBubble.tsx:112-118; Composer.tsx:154; PrivacyPage; auth.ts:31 | Major | Taste (voice.md "Never claim more than is true") | Add a client expiry timer at `expiresAt`. Burn on first visibility; banner "…disappears for both of you 2 seconds after it shows on their screen". Privacy: "No email or phone number. A nickname only if you set one." Onboarding: "…unless one of you reports a message." |
| 29 | The report bundle includes "Not sent" messages the contact never received; the other side is labelled "Them". | useChatSession.ts:806-830; ReportModal.tsx:244 | Major | Research | Exclude undelivered messages (or flag them), and use "Your contact". |
| 30 | Errors appear as 3–6 s toasts that re-fire on every status change, stack, cover the header and back button, and use a double live region. | Toast.tsx; ChatPage.tsx:201-231 | Major | SHOULD (Feedback) | Clear `lastErrorCode` after showing it, put errors inline or persistent, pause on hover/focus, and position toasts below the header. |
| 31 | The ⋮ menu: Escape doesn't close it (verified), it has no menu role or arrow keys, and a full-screen click-catcher sits over the page. Focus drops to `<body>` after any dialog opened from it. | ChatHeader.tsx:366-443; useFocusTrap.ts:19,42 | Major | Web (APG menu button) | Use the Popover API (light-dismiss, Escape), `role=menu`, and return focus to ⋮. |
| 32 | Navigation and sharing diverge:<br>• The `/?c=` deep link pushes `/chat`, so Back loops.<br>• Exits push `/`, so Back re-enters a wiped chat.<br>• The Start card shares `/c/` (skips onboarding) while the header shares `/?c=` (runs onboarding).<br>• The share fallback's only feedback is a colour change.<br>• The Start card has no `navigator.share`. | StartPage.tsx:223-238,312-330; ChatHeader.tsx:136-152,347-360; App.tsx:48 | Major | Web (history; `navigator.share`) | One link format (`/c/`), `replace` navigation, and one share helper (Web Share → clipboard + visible "Link copied"). |
| 33 | The timer model is muddled:<br>• The picker sits above Join, but the server ignores a joiner's choice, and it stays editable after creation.<br>• The session timer has 5 names.<br>• "Messages gone within 24 hours" shows in 1h and 4h chats.<br>• Leave omits that leaving a session chat after the contact left burns everything. | chat.gateway.ts:655; StartPage.tsx:184-191,422-479; EmptyState.tsx:107-109; ChatPage.tsx:717-746 | Major | SHOULD (one word per concept) | Picker only under "Start a chat", read-only after. A single `ttlCopy(chatTtl)` string source. Name it "Until you both leave". Leave copy warns in session chats. |
| 34 | Onboarding is 3 mandatory screens, with no skip and no history entry. Share-link joiners skip it, so the first run depends on the link. Creator: 7 inputs to a first message. | OnboardingPage.tsx; App.tsx:133-141 | Major | SHOULD (Agency: no forced tours) | Land on Start. Teach safety numbers at the join moment (Enhancement 1). |
| 35 | The type system:<br>• px only (root 200% changes nothing), 11px floor (19 uses), ~14 sizes, tokens used 1/150, body 15px.<br>• The mono stack starts at "SF Mono" and ships nothing, so the wordmark and codes change per OS (Consolas has no 900).<br>• Join accepts O/0, I/1/L. | inline styles everywhere; index.css:30-41 | Major | Web (rem, 12px min, 16px body) | A rem token scale (12/14/16/20/28 + display clamp). Ship one OFL mono for codes; set the wordmark in Plus Jakarta 800; lowercase hex codes. |
| 36 | Ember carries about 12 roles: wordmark, H1, CTA, sent bubble, focus, links, selected, burn, glow, selection, peer dot. Danger #FF3B30 sits 7° of hue from it, so Block, Wipe and "Not sent" read as brand. | grep `var(--fg)`; index.css | Major | SHOULD (one colour, one meaning) | Keep ember for the wordmark, one CTA per view, sent bubbles and focus. Dark danger #FF6B8A (7.22:1 bg, 6.85:1 panel), always with an icon and a word. |
| 37 | Installed PWA: start_url "/", no chat list, and Back/Leave push "/", so an installed icon can only start chats. On iOS the PWA's storage is separate from Safari, where links open. | public/manifest.json; ChatHeader back | Major | Taste | Owner call (Q5). At least a "Return to your open chat" row while this browser holds a seat. |
| 38 | Connectivity copy invents causes:<br>• Boot says "Check your connection" for any failure, server-side included.<br>• "Your network may be blocking it." appears after an ordinary offline blip.<br>• The chat toast contradicts the banner. | App.tsx:36-39,104-108; ConnectivityBanner.tsx:9; useConnectivity.ts:31-35,110; ChatPage.tsx:205-209 | Major | SHOULD (errors say what happened) | Probe first and reuse the banner copy map. "Back online. Reconnecting to BRNR…" |
| 39 | No forced-colors or prefers-contrast support. In forced colours the selected timer can't be told apart (start-forced-390.png). | index.css | Major | Web | Add a `@media (forced-colors: active)` pass (Highlight for selected) and a `prefers-contrast: more` bump. |
| 40 | Slop cluster, 8 tells across 6 channels:<br>• gradient-clipped wordmark and H1;<br>• breathing radial orbs + scanline overlay;<br>• emoji icons in tinted chips (🔥🔒👤, ✅, 🔥 menu, 72px 🔥/🚫) mixed with Lucide;<br>• 3-screen dot carousel;<br>• "A · B · C" taglines repeated about 6×;<br>• "Let's go → →" (text arrow + icon);<br>• all-caps tracked eyebrows;<br>• `transition: all` ×10. | AmbientBackground.tsx; index.css:337; OnboardingPage.tsx; StartPage.tsx; Composer.tsx | Major | Taste | Delete the orbs and scanlines; use a solid wordmark colour; Lucide icons inline, with emoji only where the user picks them; one tagline; icon-only arrows; name transitioned properties. |
| 41 | Minor, grouped:<br>• Theme default is "dark", not System. Fine as brand, but switch only after Rework C.<br>• Pun in a blocking error, "burned through today's free requests".<br>• Leave confirms a reversible action with danger styling.<br>• The send button scales on every empty↔text change; the peer dot pulses forever.<br>• Settings mixes global and per-chat items (nickname, report).<br>• "Tap to copy" on desktop.<br>• The typing indicator sits behind the quick-reply row at 390.<br>• Titles end in periods.<br>• The 28-word onboarding sentence. | various | Minor | Taste/SHOULD | See PASS-A/C notes. |

waived: 0

**Outside UI scope, flagged.**
- **Rate limits are about 1000× too loose.** `@nestjs/throttler` v6 reads `ttl: 60` as milliseconds (app.module.ts:27; auth.controller.ts:35,55; chats.controller.ts:68). Fix: `ttl: 60_000`.
- **The API's `/c/` page (mobile shares) is off-brand and has dead links.** It is purple, uses App Store id `000000000`, and opens `/?c=` (share-link.controller.ts).

## 3. Trust

No deceptive patterns on the gate list were found: no confirmshaming, fake urgency, hidden costs, preselection or obstruction. The 5 s timer is real, not fake urgency.

The trust risk here is security overclaim, filed as Findings:
- #17: the emoji shorthand.
- #26: wipe "both devices".
- #28: burn and privacy claims.
- #18: one-tap resume after a key change.

## 4. Landscape

Studied on 2026-10-27 (sources in LANDSCAPE.md):
- **Signal** (leader): no browser client.
- **SimpleX** (closest peer): one-time link; 4 steps; can message before the peer connects (v6.4).
- **Telegram secret chats**: the timer starts at display; device-bound.
- **Session**: no account.
- **Privnote / Wormhole** (adjacent): one-time web secret.

**Keep:**
- 12×5-digit safety numbers.
- A verified state that lapses on a key change, with manual approval to send after a change.
- Timer always visible in the header.
- "Compare in person or on a call".
- An explicit confirm before destroying.

**Avoid:**
- The lock icon as the whole trust story.
- Verification buried in settings (SOUPS 2017: 14% completed unprompted).
- Audit-logo trust badges.
- Bare duration lists.

**Frontier:**
- Message before the peer arrives (SimpleX).
- Resettable invite without changing identity (Signal usernames).
- Screenshot-safe QR.

**Openings:**
- Verification as a step of joining.
- Zero-install web first message (no peer has a browser client).
- Expiry shown as material.
- Honest "not audited" copy at the promise.
- Visible code lifecycle.

**Steps.** Creator 7 inputs, joiner 2 via `/c/` vs SimpleX 4. Not like-for-like (SimpleX excludes install), so it was not used as a rework bar.

## 5. Distinctiveness verdict

**default-assembled.** This is forced by the slop cluster (8 tells across type, colour, motion, iconography, layout and voice; #40).

- **Underneath:** two authored channels: voice (docs/voice.md fire vocabulary, dry tone) and colour (ember on charcoal). The rest are library or trend defaults.
- **Logo-off:** the 12-char code display and the fire words are recognisable; nothing else is.
- **Competitor swap:** onboarding screen 2 (three emoji feature cards) could be any privacy app.
- **Direction:** none set. Two directions to choose from:

**A. Ash & Ember (refine the current identity).**
- Source: "burner": things burn down to ash. Ember means live, ash means spent.
- Colour:

  | Role | Value |
  |---|---|
  | bg | #0D0B0A |
  | surface | #161210 / #1E1713 |
  | text | #F5EDE8 |
  | ash text | #A08578 (5.16–5.72:1) |
  | spent ash | #8F837C (5.34:1) |
  | ember accent, for live state only | #FF5C3A |
  | on-ember | #0D0B0A (6.40:1) |
  | danger | #FF6B8A (7.22:1) |
  | light | bg #FAF5F2, ember #C94021 + white (4.95:1), ash #74554A |

- Type: Plus Jakarta Sans (UI and display); one shipped OFL mono for codes and safety digits (JetBrains Mono or IBM Plex Mono, to be measured).
- Shape: radii as today, no glow.
- Motion: productive 120 / 200ms on ease-out; one expressive 600ms burn (wipe / expire) only; no ambient loops.
- Signature element: the code card with a visible lifecycle (waiting → used → burned).
- Signature moment: a sent bubble cools from ember to ash as it nears its real expiry.
- Voice:
  - Button: "Start a chat".
  - Empty state: "Waiting for your contact. Send them the code."
  - Error: "Couldn't reach BRNR. Trying again in 9 s."
- Landscape position:
  - vs Signal (blue, Inter, list UI): warm, mono codes.
  - vs SimpleX: no audit badges.
  - vs Telegram: timer as material, not an icon.

**B. Matchbook (light-first, printed ephemera).**
- Source: a burner is a throwaway object, like a matchbook or a ticket stub: printed, torn, struck once.
- Colour:

  | Role | Value |
  |---|---|
  | paper | #F4EEE3 |
  | stock | #E9E0D1 |
  | ink | #1F1A17 (14.93:1) |
  | strike red | #B3321C (5.36:1 on paper; white on it 6.20:1) |
  | muted ink | #6B5E55 (5.42 / 4.78:1) |
  | danger | plum #8E1F4F (7.4:1), far from the strike hue |
  | dark | a charcoal night variant, derived |

- Type: a condensed grotesk for codes and display (OFL candidate, to be measured), with Plus Jakarta for text.
- Shape: square corners and perforated edges on the code stub, so shape signals tear-off.
- Motion: one "tear" when the code is used, plus the burn on wipe.
- Signature element: the code as a ticket stub that tears when the second seat fills.
- Voice:
  - Button: "Strike a chat".
  - Empty state: "One stub, one person. Hand it over."
  - Error: "Couldn't reach BRNR. Trying again in 9 s." (Security copy stays plain.)
- Landscape position: no peer is light-first or print-material. It differs from A on base, shape and type.

Both directions pass the default check. The default for a generic private-chat prompt would be a near-black base with a neon green or violet accent, Inter, a lock icon and glass.

## 6. Type

**Plus Jakarta Sans 400–800 (@fontsource).** Verdict: **keep.**
- Legible at 15–16px; thin at 11px muted.
- 900 is requested in 6 places and renders as 800.
- Uses proportional figures, but timestamps and counters change in place, so they need `tabular-nums`.
- Scaling: FAIL (px only).
- Fix: 16px body, rem scale.

**Mono stack ("SF Mono" → … → monospace).** Verdict: **replace.**
- No face is shipped, so the wordmark and codes depend on the OS.
- Windows renders Consolas Bold for 900.
- Confusable pairs (B/8, D/0, and O/0 I/1/L on join) are uncontrolled.
- `type-eval.js` was not run on off-Apple renderers (Unverified).

## 7. Reworks

**A. Explicit seat lifecycle** (bar: cluster).
- **What changes:**
  - Only the server creates codes.
  - Join is an explicit one-tap claim on `/c/` and on Start.
  - A rejoin is proven by the pinned identity key, not the per-tab burner userId.
  - Refusals (full, no such chat, wiped, blocked) render as a page before any chat UI.
  - Leave frees the seat.
  - Tokens refresh before every hello.
- **Evidence:** #1, #2, #20, #21, #24 share one cause: a socket hello on any 12-char string implicitly means create, join, rejoin or refuse, decided by a userId count, using whatever token the tab holds.
- **Cost:** gateway hello, a create endpoint, 2 web routes, contracts. The mobile client shares the gateway, so this is a coordinated change.
- **Unlocks:** returning to a chat, safe link previews, no mistype trap, and real code states.
- **Smallest experiment:** log the deviceId on `ws_hello_chat_full` (gateway:621) for a week to size the reopen lockout. Meanwhile ship the token-refresh fix (#1), which stands alone.

**B. Room phase as explicit client state** (bar: cluster).
- **What changes:** a phase enum (waiting / paired / contact away / ended) from the roster plus ParticipantJoined and a new ParticipantLeft. Waiting owns the code, link and QR, with the composer disabled or queued. Paired is announced and offers verification.
- **Evidence:** #3, #22, #23, #10 (announcements), #15. Phase is inferred today from socket status plus `messages.length`.
- **Cost:** ChatPage, ChatHeader, EmptyState, Composer, useChatSession, plus one gateway event.
- **Unlocks:** the "chat ready" card and countdown go away (Start goes straight into the waiting phase), and verification at join.
- **Smallest experiment:** the waiting phase only, tested with 5 people; count "where's the code?" moments.

**C. Semantic colour roles** (bar: system).
- **What changes:** add `--on-accent`, `--accent-text`, `--danger` (re-hued), `--warning`, `--receipt` and a fixed `--text-muted` per theme, with a forced-colors map, and migrate about 45 inline colour literals in 15 files.
- **Evidence:** #5, #6, #7, #8, #36, #39. Dark-only white-alpha literals mean the light theme can't be fixed by editing tokens alone.
- **Cost:** mechanical, low risk. measure-runner re-verifies.
- **Unlocks:** clears 4 Blockers and makes System-as-default safe.
- **Smallest experiment:** migrate MessageBubble and Button, then re-measure at 390 and 1440 in light, dark and forced colours.

## 8. Enhancements (7)

**Flows**
1. **Verification at the join moment** (Responsibility).
   - On ParticipantJoined: "Your contact is here. Compare safety numbers while you're both on the line?" with the digits, dismissible.
   - Both people are on the channel they just used to pass the code (landscape opening 1; 14% unprompted completion).
2. **Tab title while waiting** (Agency).
   - "Waiting · BRNR" → "Contact joined · BRNR". The creator is off in another app pasting the code.
   - Today there are no notifications and a static title.

**Information architecture**
3. **Code lifecycle on the code card** (Agency).
   - States: waiting → used → burned, plus "Burn this code, make a new one" before anyone joins.
   - Closes the leak window in #21 (opening 5).

**Visual and brand**
4. **Expiry as material** (Delight).
   - A sent bubble steps from ember to ash in 4 static steps tied to its true time left, with the time left in its accessible name.
   - Only after #28 is fixed.

**Content**
5. **"Not independently audited" on the Encrypted status itself** (Responsibility), not only in 12px footers (opening 4).

**Platform**
6. **Desktop QR of the invite at ≥820px** (Flexibility).
   - Rendered locally, no scanning.
   - A zero-install handoff from a desktop creator to the contact's phone; the 1440 layout has 360px of empty gutters.
7. **Delete the quick-reply row** ("lol / brb / gotta go") once a chat has messages (Simplicity).
   - Frees about 48px at 390 and fixes the hidden typing indicator.
   - Generic suggested-reply chips are a template tell.

## 9. Unverified

- **#4** (session chat deleted on a network blip): code-traced; repro needs p1 offline while p2 is absent, in a "This session" chat.
- **#21** (unfurler takes the seat): which real link previewers execute JS.
- **The reopen lockout (#2)** is proven for a new tab in the same browser; a different device was not tested.
- **Screen readers:** a VoiceOver/NVDA walk of messages, toasts and toggles.
- **Layout and zoom:** 320px width, phone landscape, 1.4.10 reflow at 400% zoom, and 2.4.11 focus not obscured.
- **Identity-change (TOFU mismatch) screen:** not triggered live.
- **Peer events:** peer-left and peer-blocked views on the other side; message expiry live.
- **Toast close target size**; the reaction picker and context-menu target sizes.
- **Mono and type rendering** on Windows, Android and Linux (type-eval.js); the candidate OFL mono faces.
- **Light-theme sent bubble:** #C94021 + white computed at 4.95:1; the light chat screenshot was visual only.
- **Two tabs of the same chat racing the IndexedDB ratchet.**
- **PWA:** install, standalone launch, and the update banner path.
- **Landscape:** Signal support pages were blocked (403), so those claims come from search summaries.
