# BRNR web: live UI/UX review (2026-12-04)

## 1. Summary

**Scope.** Whole web app on `main` at f9072aa, driven live on the local e2e stack (web :4175, test API :3200). Profile: `brnr-web/.loupe.md` (Ash & Ember, release stage). Owner decisions respected: no focus rings, they/them copy, mobile app out of scope.

**Verdict.** The product is honest, careful and mostly correct. Nothing in this run broke a task. But the chat screen itself, where people spend 95% of their time, is still the least designed part of BRNR. Messages appear with no motion. Status is spread across three 12 px chips that wrap to three rows on a phone. The joined row never updates. Desktop is a 720 px phone column in a black field. Four journeys (receipts, view once, "they left", a wiped link) show state that contradicts itself. The two loudest identity pieces, the burn glyph and the green "Verified" chip, are the two weakest drawings on screen.

**Do first.**
- Rework A, a single status line that replaces the three chips and the stale joined row (findings 3, 4, 8, 9, 14).
- Give send and receive a real motion system (finding 1).
- Fix the receipt downgrade (2) and the safety-number primary button (5).

**Assumptions.** I used the profile as written. Register is "expressive but trust-critical", so motion is "serious tone, relaxed pace".

**Run notes.**
- **Driven.** Playwright MCP, headless Chromium, `browser_run_code_unsafe` with separate contexts and their own `cf-connecting-ip`.
  - Pair 1: creator at 390×844 (touch, system light), joiner at 1440×900 (dark).
  - Pair 2: creator at 1440×900 (light, `reducedMotion: reduce`, 1-hour timer), joiner at 390 (dark), plus a third person at 390 (light).
  - Three chats created in total, well under the 5/min limit.
- **Journeys covered:**
  - start (default, dark, timer picker, "What our server sees", join errors);
  - create, waiting card, QR, share and copy, a queued message;
  - the /c invite, join, the joined moment;
  - typing, send and receive, reactions, the message menu (hover and tap);
  - view once (arm, send, reveal, burn);
  - safety number and Mark verified;
  - the ⋮ menu, the settings drawer and a theme switch, the report sheet;
  - offline, sending offline, reconnect;
  - quick exit (Esc Esc) and Back;
  - Leave and Wipe dialogs, wipe burn frames, the ended page;
  - opening a wiped chat's link, the third-person refusal, the privacy page;
  - long strings and a URL, multi-line, emoji-only, and a simulated keyboard at 390×470.
- **Evidence.** Screenshots are in `docs/reviews/ux-overhaul-2026-12/shots/`, cited as `[NN]`. DOM measurements came from inline `evaluate` calls and are quoted where used.
- **Not run.**
  - loupe `measure-runner.js`, `stress-runner.js` and `type-eval.js`. Contrast and targets are already gated by `contrast.test.ts` and `07-accessibility.spec.ts`; I spot-checked font sizes and targets instead (no target under 24 px found).
  - Fresh landscape research. The caller is running a separate messaging-app study; section 4 reuses `docs/reviews/loupe-web-2026-10-27/landscape.md`.
- **Side effects.**
  - Playwright contexts were closed and the stack stopped (`e2e-stack.sh stop`).
  - One `navigator.clipboard.readText()` call returned the host clipboard. I didn't record or reuse it.
  - No source file was edited.

**Prior reviews.** I didn't re-file anything the 2026-10-27 loupe or the 2026-11-06/07 audits closed. Where I disagree with one of their conclusions, I say so in the finding (5, 10, 16).

## 2. Findings

| # | Finding | Where | Impact | Apple | Fix |
|---|---|---|---|---|---|
| 1 | **Send and receive have no motion at all.** A sent bubble is fully drawn on the first frame after Enter [26-send-frame-16ms], and incoming bubbles just appear. The only keyframes in the app are `fadeIn`, `rise`, `typingDot`, `spin`, `burnAway`, `fadeAway`, `logBurn` and `cool`; none applies to `.msg`. In a chat app the send/receive beat is the core feedback loop: it confirms "it left my hands", and here it is missing while the rarely seen burn gets 600 ms. | `ui.css` `.msg` (no animation); `MessageList.tsx` | Major | SHOULD (Feedback) | Add a 200 ms `--ease-out` entrance on `.msg-mine` (translateY 8px → 0, opacity .6 → 1, from the composer side) and a 120 ms fade-up on `.msg-theirs`, plus a 120 ms height transition on the list so older bubbles slide up rather than jump. Reduced motion: opacity only. Use the existing `--motion-panel`/`--motion-micro` tokens. |
| 2 | **Read receipts downgrade.** Only the latest seen message gets ✓✓. Earlier messages flip back from ✓✓ to ✓ when a newer one is seen, which in WhatsApp/Signal grammar means "delivered, not read". Observed: "hey, it's me…" showed Seen [24], then Sent with a single ✓ after the next message [42, 55]. | `MessageBubble.tsx:289-290` (`seen` = "last seen"); `chat/state.ts:226` | Major | SHOULD (Feedback) | Mark every own message at or before the last-seen id as seen (monotonic), or move to iMessage grammar: no per-bubble ticks, one "Seen 2:01" line under the newest seen message. Don't show ✓ on a message that has been seen. |
| 3 | **The chat header costs 160 px on a phone and buries status in 12 px chips.** At 390 the header is three rows: the code, then "Encrypted" + timer chip, then a "Not verified" chip on its own row [24, 49]. That is 19% of the screen, and 17% with the keyboard up [79]. Each chip has a different treatment (bare text, outlined chip, outlined button). All status text is 12 px, the smallest on screen, for the most trust-critical facts. On desktop the same chips read as a toolbar of tags [23]. | `ChatHeader.tsx`, `.chat-header-phase`, `.chip-wide`, `.chip-btn` | Major | SHOULD (Hierarchy) | See Rework A. One status line: "Encrypted · Not verified · Burns in 23 h" as a single tappable sentence, 14 px, one row, truncating the least important part first. Drop the code from the header once paired (it's in the joined row and ⋮ → Copy code). |
| 4 | **The joined row never updates.** After the contact leaves, the creator's log still says "They're here." next to a header that says "They left this chat" [82]. After stepping away it still says "They're here" [52]. After verifying, the row still offers "Compare safety numbers" [49]. A frozen sentence that contradicts the header erodes trust in every other status line. | `JoinedRow.tsx`; `ChatPage.tsx` phase | Major | SHOULD (Feedback) | Make the row a log event with a timestamp ("They joined · 1:57"), never a live status. Add events for "They left · 2:03" and "You verified their safety number". Hide the compare button once verified (show "Verified" text instead). |
| 5 | **"They match. Mark verified." is the filled primary button.** It is the most prominent control in the safety-number sheet, ahead of the comparison itself [43, 44]. One tap marks verified without reading 60 digits. Signal puts "Mark as verified" as a secondary text action under the number. It is also two sentences with a period in a button, against `voice.md` (verb-first, 1–3 words). I disagree with the Nov audit, which accepted this layout. | `SafetyNumberDialog.tsx` | Major | SHOULD (Responsibility) | Make "Scan their QR" the primary (it really compares), and "Mark verified" a secondary or text button labelled "Mark verified". Put the sentence above it: "Only mark it if every group matched." |
| 6 | **View once contradicts itself on the sender's side.** After the receiver reveals it, the sender still sees the full plaintext in a full-colour ember bubble labelled "Burned" [42, 49]. The receiver's bubble disappears with no trace (only an sr-only "View-once message burned") and the list jumps up [41]. | `MessageBubble.tsx` view-once branch | Major | SHOULD (Feedback) | Sender: collapse to a tombstone "View once · Opened 1:58" in ash, without the text, which is what "burned" promises. Receiver: leave an ash tombstone "View once · Burned" so the history doesn't reflow and both sides see the same event. |
| 7 | **Hover tint sticks after a tap on touch and fakes state.** `.icon-btn:hover`, `.send-btn:hover` and `.chip-btn:hover` aren't guarded by `@media (hover: hover)`. After tapping View once off, the flame button keeps the tinted fill that also means "armed" [42 vs 35]. ⋮ stays tinted after its menu closes [49, 52]. iOS keeps `:hover` after a tap, as `ui.css:871-877` already notes for discreet mode. | `ui.css:79, 393, 446, 543, 683, 835, 860` | Major | Web | Wrap every `:hover` tint in `@media (hover: hover)`, keeping `:focus-visible` unconditional (the owner's no-ring decision stands). Give the View-once armed state a distinct mark beyond the tint: an ember icon plus `aria-pressed` styling with an ember inset border. |
| 8 | **The creator is left in limbo when the contact leaves.** The only signals are 12 px header text and the composer placeholder "They left this chat" [82]. There's no log event, no explanation of what happens next (do messages still burn on the timer, can they come back), and no next action. The composer looks live. | `ChatPage.tsx` phase "left"; `Composer.tsx` | Major | SHOULD (Agency) | Insert a log event "They left · 2:03. They can't come back. Messages still burn at 3:01." Disable the composer with that reason. Offer "Wipe now" and "Start a new chat" in the composer slot. |
| 9 | **The person who leaves gets no confirmation.** Leave lands on the Start page with no toast and no "You left" state [81]. They can't tell whether it worked, and the page looks the same as before they ever chatted. | Leave handler, `ChatPage.tsx` → `/` | Major | SHOULD (Feedback) | Reuse the ended screen: "You left the chat. Your copy is gone from this browser." plus "Start a new chat", as Wipe already does [62-2000ms]. |
| 10 | **A wiped or full chat's link still says "Someone invited you to a burner chat".** The invite page never checks status. A stranger taps Join, then reads "They wiped this chat", which is wrong from their side because they were never in it [63, 64]. On a full chat they get "This chat already has two people." [75, 76]. The Start page's Join already does a status check ("No chat with that code") [06], so the API exists. The 11-07 audit closed refusal as "full-screen page added"; the extra step remains. | `JoinPage.tsx`; `ChatRefusal.tsx` | Major | SHOULD (Feedback) | Check status on /c load and render the outcome in place of the invite: "This chat has ended. Ask whoever sent the link for a new one." / "Someone already joined this chat. Ask for a new link." Keep the one-tap Join only for an open seat. |
| 11 | **Desktop is a phone column in a void.** At 1440 the chat is a 720 px column and 720 px of the width is flat black or flat cream [23, 77]. The waiting card is a full-width tinted box with 600 px of nothing under it [71]. The start page is a 400 px stack centred on a blank canvas [02]. Nothing uses the width: no persistent code card, safety panel or timer. | `.chat-page` max-inline-size; `StartPage.tsx` | Major | Taste (reviewer judgement) | At ≥1024 px, use a two-pane layout: the chat log (max 680 px) plus a 320 px side rail holding the code card lifecycle, safety-number status, timer and chat actions (today's ⋮ items). That removes the header chips on desktop entirely. Start: put the code-card signature beside the CTA (see Enhancement 1). |
| 12 | **Message grouping breaks on desktop.** On pointer devices every own `.msg` keeps a 28 px meta row (it hosts the hover "…" button), so a run of four own messages has 30 px gaps [77]. The same run on touch packs at 2 px [78]. Measured: desktop meta height 28 per message; touch 0 except the last. | `ui.css:820-838` `.msg-actions-btn` in the meta row | Major | Taste (reviewer judgement) | Position the actions button absolutely beside the bubble (inline-start for mine, inline-end for theirs), outside the flow, so grouped messages keep `--msg-gap-grouped` on every input type. |
| 13 | **The QR opens inside a capped card that scrolls internally.** "Show QR code" expands the waiting card, which then clips its own copy behind an inner scrollbar: the seat warning and the waiting line are cut off [12, 14], with 600 px of empty space below. | `CodeCard.tsx`; card `max-block-size`/overflow | Major | SHOULD (Layout) | Remove the cap and let the card grow, or open the QR in its own sheet with the code beneath it, which is better for holding a phone up to another phone. |
| 14 | **"Waiting for them to join" is said three times.** It's in the header, the card's body line and the composer's hint [11]. The code also appears twice, in the header and the card. | `ChatHeader.tsx`, `CodeCard.tsx` | Minor | Taste | While waiting, drop the code and the phase from the header. The card owns both. Keep one line: "Send them the link. The first person to open it gets the seat." |
| 15 | **The burn glyph reads as a crosshair or hot-cross bun.** At 10 px, four quarter-rounded squares with 1 px gaps make a ⊕ [24, 27, 30]. It sits next to every timestamp, so it's the most repeated mark in the app, and nothing teaches what it means (only a `title`). The 11-07 audit replaced the earlier "cellular signal" drawing with this one, and it still doesn't read as time running out. | `ui.css:901-912`; `MessageBubble.tsx:275` | Major | Taste | Replace it with a single SVG ring that depletes clockwise (conic or stroke-dashoffset), like a clock or kitchen timer, in `--text-muted`, turning ember only in the final step. Or drop it from bubbles and let the sent-bubble cooling (`--bubble-mine-1..3`) carry the meaning, as the profile's signature moment intends. |
| 16 | **Bright green "Verified by you" is outside the palette and the loudest thing on the dark header** [49, 52]. The palette (`.loupe.md`) has ember for live, ash for spent and danger in raspberry; no success green is defined. It reads as a generic "success" badge. | `ChatHeader.tsx` verified chip; the token behind it | Minor | Taste | Use `--text-primary` with a filled shield icon. Verified should feel settled, not celebratory. If a colour is wanted, use ember on the icon only, since verification is a live fact about the session. |
| 17 | **The settings drawer is a side panel on a 390 phone with a 78 px scrim strip** [47]. Sections have uneven spacing: "Read receipts" and "Discreet mode" have no gap or divider between them, while the nickname helper is 16 px and the others are 14 px. | `SettingsDrawer.tsx`; `.dialog-drawer` | Minor | SHOULD (Layout) | Below 600 px use the bottom-sheet variant the other dialogs use. Add `--sp-4` and a hairline between switch rows; use one helper size (14 px). |
| 18 | **The Quick exit copy is desktop-only and shows ⋮ as a glyph.** "press Esc twice (or choose Quick exit in ⋮)" appears on a touch phone with no Esc key, and Figtree renders ⋮ like a colon [47]. In the ⋮ menu, Quick exit is 2 taps. | `SettingsDrawer.tsx` Quick exit | Minor | Taste | Touch: "Choose Quick exit in the menu (the three dots) to leave for a blank page." Pointer: keep Esc twice. Consider a header long-press or a two-finger tap as a 1-step exit on touch. |
| 19 | **A pending (offline or queued) bubble looks exactly like a sent one.** It's full ember, with only 12 px "Waiting to send" or "Sends when they join" text under it, and the time on a separate second line misaligned by 16 px [15, 53]. | `MessageBubble.tsx` pending/queued meta | Minor | SHOULD (Feedback) | Pending: `--bubble-mine-2` (ash-warm) fill plus a clock icon inline in the meta row ("Waiting to send · 2:00", one line). Animate to full ember on ack, which also gives the send beat (1) a second stage. |
| 20 | **The typing indicator is pinned to the composer, not to the conversation.** With a short history it floats 800 px below the last message [25]. | `TypingIndicator.tsx` placement | Minor | Taste | Render it as the last item in the log (a ghost incoming bubble), so it sits where their message will appear. |
| 21 | **URLs aren't tappable.** A pasted maps link is plain text [77, 78]; no anchors were found in the log. Previews are rightly absent for privacy, but not being able to tap a link sends people to copy-paste on a phone. | `MessageBubble.tsx` text render | Minor | Taste (reviewer judgement) | Linkify `https?://` with `rel="noopener noreferrer nofollow"` and `referrerpolicy="no-referrer"`, no previews. On tap, confirm the destination host ("Open maps.example.com?"). |
| 22 | **The invite copy doesn't know the timer and is a wall of text.** A 1-hour chat's invite says "Messages burn within 24 hours." [72, 75]. The page has three stacked centred paragraphs, the conditional "if their BRNR is still open", and a smaller CTA than Start's [20]. | `JoinPage.tsx` | Minor | Taste (voice: specific) | Send the timer in the fragment or fetch it with the status check (10), then "Messages burn 1 hour after they're sent." Cut to two lines and make the full-width CTA match Start. |
| 23 | **The Start page timer picker is a radio-card grid with an orphan.** "Until you both leave" sits alone on a full-width row [04]. The selected card uses a white or black outline (not ember, which the profile reserves for live state). The summary sentence stays above while the picker repeats it below, and "Change"/"Done" is a link that moves the page. Settings has the same 2+1 orphan for Theme [47]. | `StartPage.tsx` picker; `RadioGroup.tsx` | Minor | Taste | Use a 4-up segmented control (1 h · 4 h · 24 h · Until you leave) that is always visible under the CTA, with no Change step. That saves one tap and one layout shift. Theme: 3-up segmented. |
| 24 | **The ended, refusal and wiped pages are the stock icon + H1 + button template**, vertically centred with no wordmark and no way back except the CTA [62-2000ms, 76]. "This chat already has two people." ends in a period and gives no next step. | `ChatRefusal.tsx`; ended screen | Minor | Taste | Keep the burn-to-ash handoff, but end on the code card in its "burned" state (the profile's signature element) with the struck code, the time it ended and who ended it: "Ended 2:04 · wiped by you". Add the wordmark as a home link. |
| 25 | **The view-once hint flame is about 9 px beside 16 px text, and the composer's View-once button is a flame**, the same icon as the header's "Ends in" chip and the Wipe menu item [35, 46]. One icon carries three meanings: timer, wipe and view once. | `Composer.tsx`; `ChatHeader.tsx`; menu | Minor | SHOULD (one symbol, one meaning) | View once → `EyeOff`/`Eye` (Lucide, already a dependency). Flame stays for burn timing only; Wipe uses the trash or eraser glyph that the danger rows already pair with a verb. |
| 26 | **The wordmark is Bricolage Grotesque 700 at default optical size.** At 44 px it reads as a generic bold grotesque [01, 02]; Bricolage's character (ink traps, opsz contrast) only shows at higher `opsz` and in heavier or condensed instances. | `index.css` `.wordmark` | Polish | Taste | Set `font-variation-settings: "opsz" 96, "wdth" 75` (the variable font ships both axes) at 800 weight, and test against the Start CTA. Typography only, no new asset. |
| 27 | Polish, grouped: | various | Polish | Taste | Small fixes. |
|  | • An emoji-only message renders at body size [78], when it could render at 2× with no bubble. |  |  |  |  |
|  | • The reaction chip sits between the bubble and the meta, pushing the timestamp down [33], when it could overlap the bubble's bottom edge. |  |  |  |  |
|  | • The joiner's empty chat has an orphan divider with no date above "You joined" [73]. |  |  |  |  |
|  | • "Next burns in 1 h 1 min" shows on a brand-new 1-hour chat [78]. |  |  |  |  |
|  | • An sr-only "View once works after they join." stays as the composer's description after joining (checked: `span.sr-only#_r_7_`). |  |  |  |  |
|  | • `index.html` has a duplicate `<title>`. |  |  |  |  |
|  | • The Report sheet preselects "Spam" [50]. |  |  |  |  |
|  | • The privacy page has no back affordance above the fold [65]. |  |  |  |  |

waived: 0

## 3. Trust

No deceptive patterns found in what was seen. The one honesty problem is finding 6: a sender's bubble labelled "Burned" still shows the plaintext, so the label claims more than the screen does. That is a `voice.md` "never claim more than is true" breach, not a dark pattern. Encryption copy everywhere I looked says "end-to-end encrypted" and "hasn't been independently audited", and it's consistent.

## 4. Landscape

Reused from `docs/reviews/loupe-web-2026-10-27/landscape.md` (2026-10-27). Fresh research is with the caller's parallel study. Points used above, marked `(unverified)` where from memory:
- **Keep.** Per-message receipts that only ever move forward (WhatsApp, Signal) (unverified). A secondary "Mark as verified" under the number (Signal) (unverified). View once leaves an "Opened" tombstone on both sides (WhatsApp, Signal) (unverified).
- **Avoid.** Status as a row of pills. The centred narrow column on desktop that every web messenger defaults to.
- **Frontier.** A send animation that moves the bubble from the composer (iMessage, Telegram) (unverified). Contact presence as one quiet line under the name (iMessage, WhatsApp) (unverified).
- **Opening.** No peer makes the timer a material. BRNR's `--bubble-mine-1..3` cooling is that opening, but at 24 h the steps are invisible in a normal session, and the glyph (15) competes with it.

## 5. Distinctiveness verdict

**Partly authored.**
- **Authored:** the palette (Ash & Ember, raspberry danger), the struck-through used code in the joined row [24], the wipe's ember-climb burn [62-300ms], and mono codes in JetBrains Mono.
- **Library or template default:**
  - the ended, refusal and wiped pages (icon + H1 + button);
  - radio-card grids with orphans;
  - outlined pill chips;
  - centred single-column desktop;
  - default bubble shapes with no group corners.
- **Logo-off test:** the chat screen could be any warm-themed chat template. The Start page and the joined row could not.
- **Tells counted:** the generic empty-state template ×3, pill-row status, and an icon used for three meanings. The orbs, gradients and emoji chips from October are gone.
- **The signature moment never shows.** Cooling from ember to ash needs hours to show a step, and no other motion in the app carries the brand.

## 6. Type

- **Bricolage Grotesque Variable (headings, wordmark).** Loaded. It's used at 700 with no opsz/wdth settings, so its personality is flattened at display size (26). Headings at 20–44 px read well.
- **Figtree Variable (UI).** Loaded. Body 16 px is good. All status and meta text sits at 12 px, which is at the floor and carries the most important facts (3).
- **JetBrains Mono Variable (codes, safety digits).** Loaded. The header code is set at 500/14 px next to Figtree status text, and the card code at about 30 px in ember. Safety digits are set well [43].

## 7. Reworks

**A. One status line instead of chips plus a frozen row.**
- **What changes.** Today the header has the code, a phase, a timer chip and a verify chip, and the log has a joined row with a stale sentence and a CTA. After: a two-line header (the name or code, then one 14 px sentence that updates live: "Encrypted · Not verified · burns in 23 h", "They stepped away", "They left at 2:03"). The log holds timestamped events only.
- **Bar.** Cluster: findings 3, 4, 8, 14 and 16 share one root, which is that status lives in three places with three renderers.
- **Evidence.** The header is 160/844 px at 390 [24]. The joined row contradicts the header [52, 82]. The compare CTA is stale [49].
- **Cost.** `ChatHeader.tsx`, `JoinedRow.tsx`, the phase mapping in `ChatPage.tsx`, and e2e selectors (`.chat-header-phase` is used in 09-lifecycle). Low learnability risk.
- **Unlocks.** It frees 60–80 px on mobile, gives one place to announce changes (a single live region), and the desktop side rail (11) inherits it.
- **Smallest experiment.** Prototype the header with static strings for the 6 phases and screenshot all 6 at 390 and 1440.

**B. Desktop two-pane.** This one is close to the bar rather than over it. On peer-gap grounds, the evidence is shots [23, 71, 77], the cost is one layout plus moving the ⋮ items into a rail, and it unlocks a permanent code-card lifecycle. Treat it as Enhancement 2 if the owner prefers not to restructure.

## 8. Enhancements

1. **Craft: make the code card the Start page hero.** The profile's signature element appears only after you create a chat. Show a live preview card on Start (a placeholder code being "cut" as you tap Start), so the first screen shows the product's object instead of a centred form. Specific to BRNR's one-code model.
2. **Clarity: desktop side rail** (see Rework B). Code card, safety number, timer and actions are always visible at ≥1024 px.
3. **Delight: show the cooling.** Tie the bubble step to the fraction of TTL elapsed (already done), and also briefly preview it on send: a 600 ms ember-to-current-step settle. That way every send shows the material once, even in a 24-hour chat.
4. **Feedback: a two-stage send.** Pending (ash fill and clock) becomes sent (ember) on server ack. This uses the same tokens and fixes 19 while giving 1 a meaning.
5. **Agency: a "Seen" line, not ticks.** Same data, less noise. It removes the double-check glyph next to the burn glyph, which is visual clutter in every meta row today.

## 9. Coverage

| Area | Status |
|---|---|
| Contrast | Source (`contrast.test.ts`, prior audits); not re-measured |
| Targets | Measured (no interactive element under 24 px on the chat page) |
| Type sizes | Measured (12 px floor for meta and status) |
| Keyboard walk | Not checked this run (prior a11y audits) |
| Reduced motion | Source and by eye (global 0.01 ms override, `index.css:284`) |
| Dark / light | By eye, both, mobile and desktop |
| Forced colours / increased contrast | Not checked |
| 200% text / RTL / pseudo-loc | Not checked |
| Offline / reconnect | By eye [51–55] |
| Long strings | By eye [77, 78] |
| Empty, error and ended states | By eye [06, 63, 73, 76, 62-2000ms] |

## 10. Unverified

- Real iOS and Android keyboards: only a viewport resize to 390×470 was simulated [79]. Verify on a device with `interactive-widget=resizes-content`.
- The native share sheet: `navigator.share` exists in headless, so Share link gave no visible feedback [13]. Verify on a device.
- Burn timers at their real expiry and bubble cooling steps: no `page.clock` run this time (11-07 audit covered it).
- Scan their QR (camera), notifications opt-in (headless reports denied), and the PWA install flow.
- Forced colours, 200% text, RTL and pseudo-localisation.
- Report submission. I didn't send one.

## 11. Offer

Fixable in code now, grouped:
- Motion: 1, 19.
- State logic: 2, 4, 6, 8, 9, 10.
- CSS layout: 7, 12, 13, 17, 20.
- Copy: 14, 18, 22, 24.
- Icons and tokens: 15, 16, 25, 26.
- Polish: 27.

Need a design decision first: 3 and 11 (Reworks A and B), 5 (which button is primary), 21 (linkify policy), 23 (segmented picker).

Guardrails:
- A stylelint rule in the existing config banning bare `:hover` outside `@media (hover: hover)` (7).
- A unit test in `chat/state.test` that `seen` is monotonic (2).
- An e2e assertion in `09-lifecycle.spec.ts` that the joined-row text changes after Leave (4).
- An e2e assertion that /c on a wiped code never shows "Someone invited you" (10).
