# BRNR web: UI/UX design and product flow re-audit (2026-11-07)

**Scope.** I re-reviewed from scratch on `main` at e14a4c3, after the 2026-11-06 plan shipped (phase log, `docs/design-system.md` "Web: Ash & Ember", `docs/voice.md`). I read the pages, the chat components, `ui.css`/`index.css`, `ttlCopy.ts`, `quickExit.ts` and, where the UI makes a claim, the API code behind it (`block.service.ts`, `chat.gateway.ts` `endChat`, `seats.repo.ts` `end`).

- **Driven.** Headless Chromium (Playwright 1.64), using two contexts with their own `cf-connecting-ip`, as in `09-lifecycle.spec.ts`. Mobile contexts are touch (`isMobile`, `hasTouch`).
  - Run `dk-*`: dark, creator at 390 and joiner at 1440.
  - Run `lt-*`: light, creator at 1440 and joiner at 390.
  - Run `burn-*`: a 1-hour chat, light 390 and dark 1440, with `page.clock` at +0/31/46/55 min, then 320 px, offline, and the "Until you both leave" timer.
  - Each run covers the whole journey: create → Show QR → Share link (clipboard) → opt-in notify → 2 queued messages → invite page → join → chat (view once, reactions, delete + Undo) → burn explainer, safety number, ⋮ menu, Report → return list → quick exit → Leave / Block / Wipe dialogs → wipe → contact rejoins by code.
  - Production: one `prod-*` run (light, 390 creator, 1440 joiner) on https://brnr.ashwinsathian.com. I created **1 chat** and wiped it, and reported or blocked nothing. Production needs no `cf-connecting-ip`: Cloudflare answers 403 to a client that sends one.
- **Method.** I applied:
  - the Vercel Web Interface Guidelines, fetched live;
  - the app-screen rules from design-taste-frontend;
  - the ux-copy patterns;
  - a loupe critique covering slop, structure, visual, interaction, content, platform fit, distinctiveness and red team. This run is the "/loupe re-run" deferred from Phase 7.
- **Not run.**
  - taste `inspect.mjs`, because it writes into the repo.
  - loupe's `measure-runner.js`: contrast and the accent allowlist are already enforced by `contrast.test.ts` and `07-accessibility`.
  - Fresh landscape web research. The peer comparison is carried over from 2026-11-06.
- **Shots** are in `docs/reviews/audit-web-2026-11-07/ux-shots/`. Names are cited as `[shot]`.
- **Console.** 0 errors in all four runs, production included. That includes no CSP-blocked analytics beacon.

**Verdict.** The 2026-11-06 plan landed. Start is one action and says the wedge. The joiner gets a real invite page. Destructive actions have dialogs or Undo, the joined moment is a row, and expiry is visible on every bubble. This now reads as a designed product, not a generic chat.

What's left is mostly where the new pieces meet the rest of the app:

- **IME bug.** The composer sends on Enter while an IME is still composing.
- **Mobile overlap.** On mobile the "New messages" pill covers the message action bar.
- **Countdown and glyph.** The header countdown measures the wrong thing on 1 h and 4 h chats, and the burn glyph is drawn as a cellular-signal icon.
- **Model and quick exit.** Block and Wipe are the same action under two names. Quick exit lands on the most identifying page BRNR has.

---

## Findings

### ZUX-1: Enter sends the message while an IME is still composing · Major (High)
- **Where:** `components/chat/Composer.tsx` `handleKeyDown`: `if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); }`. Nothing checks `e.nativeEvent.isComposing` or keyCode 229.
- **Evidence:** I typed "にほんご" and sent an Enter keydown with `isComposing: true`, the event Chrome and Safari fire when you confirm an IME candidate. The text went out as a message [burn-light390-55min: the "にほんご" bubble]. For Japanese, Chinese and Korean typists, every candidate confirmation sends half a sentence, and a sent message can only be undone through Delete for both. The page-level Esc handler already guards `e.isComposing` (`ChatPage.tsx`), so the codebase knows the pattern. Only the composer misses it.
- **Fix:** `if (e.nativeEvent.isComposing || e.keyCode === 229) return;` at the top of `handleKeyDown`, plus a unit test. The SettingsDrawer nickname field (`onKeyDown` Enter) needs the same guard.

### ZUX-2: On touch, the "New messages" pill covers the message action bar · Major (Medium)
- **Where:**
  - `ui.css:660` `.jump-btn { position: absolute; inset-block-end: 5rem; … }`, a fixed offset that ignores the action bar, the view-once hint row and the CodeCard;
  - `ChatPage.tsx` shows `jumpVisible` whenever the count changed while the user wasn't near the bottom.
- **Evidence:**
  - At 390, I tapped an older message to select it. The pill sat on top of **Report** and **Delete for both**, and Playwright's tap on "Delete for both" was intercepted by `<button class="jump-btn">` for 30 s [dk-17-creator-actions, dk-18-delete-undo-toast].
  - It reproduced on production [prod-17-creator-actions].
  - The pill also stays up and still says "New messages" after those messages were seen [dk-21-menu].
  - Selecting an older message is exactly when you're scrolled up, so the two collide in normal use, and Report is one of the actions hidden.
- **Fix:**
  - Hide the pill while a message is selected, or offset it by the action bar's height (`inset-block-end: calc(5rem + var(--action-bar-h, 0px))`, set by the bar).
  - Clear `jumpVisible` once the newest message has scrolled into view, not only on reaching the bottom.

### ZUX-3: The header countdown says "Ends in 23 h" while every message burns in minutes · Major (Medium)
- **Where:**
  - `ChatPage.tsx` `endsIn={countdownLabel(state.chatEndsAt - serverNow)}`;
  - `ChatHeader.tsx` flame chip.
- **Evidence:**
  - In a 1-hour chat at +55 min, the header reads "Ends in 23 h 5 min" while each bubble reads "Burns at 08:24 AM", 5 minutes away, on the same screen [burn-light390-55min, burn-dark1440-55min].
  - The chip carries a flame, so it reads as "your messages burn in 23 h".
  - On the 24 h timer, chat end and message burn coincide, so the problem only shows on 1 h and 4 h, the timers people pick *because* they care.
  - The previous audit asked for "Burns in …" from `chatEndsAt` and the earliest message. It shipped with chat end only.
- **Fix:**
  - On 1 h and 4 h chats, the chip shows when the *next* message burns: "Next burns in 5 min". With no messages, show "Messages burn 1 h after sending".
  - Keep "Chat ends tomorrow at 07:24" in its accessible name and in the explainer, which already says both.
  - Leave 24 h and "Until you both leave" as they are.

### ZUX-4: The burn glyph is drawn as a phone-signal meter · Major (Medium)
- **Where:** `ui.css:895-905`. Four bars of 4/6/8/10 px rising left to right that empty from the tallest; `MessageBubble.tsx` puts them next to the sent time and the read tick.
- **Evidence:**
  - Rising bars beside a timestamp and a ✓ are the universal cellular/Wi-Fi strength icon [dk-08-joiner-paired, burn-light390-55min `▪▯▯▯`].
  - Emptying reads as "signal getting weaker", which in a chat app means *connection*. It does not read as time.
  - Under a received bubble with no timestamp (non-last in a run), the glyph floats alone and looks like a stray network indicator [dk-08, lt-11].
  - The meaning is only in `title`, which touch doesn't have, and in sr-only text.
  - This is the product's signature cue, and it currently says the wrong thing to anyone who hasn't read the design doc.
- **Fix:** Keep the four-step, shape-not-colour rule, but use a form with no network meaning:
  - four *equal* bars, like a wick or matchstick burning down from the top;
  - or a small ring that empties, which was UX-5's first suggestion.

  Consider showing the glyph only on the last bubble of a run (like the time), so it stops repeating under every message.

### ZUX-5: Block and Wipe are one action under two names · Major (Medium)
- **Where:**
  - ⋮ menu (`ChatHeader.tsx`): Leave chat · Block chat · Wipe chat, all three red;
  - the confirm copy in `ChatPage.tsx`;
  - `block.service.ts` → `gateway.endChat(code, 'frozen')`, and the wipe handler → `endChat(chatId, 'wiped')`. `seats.repo.ts` `end()` runs the same deletion for any reason.
- **Evidence:**
  - Both end the chat for both seats, delete every message from the server and stop anyone rejoining. Only the reason label differs ("You blocked this chat" vs "You wiped this chat").
  - The dialogs make them sound different by each stating half the truth:
    - Block says "No one can rejoin with this link", which Wipe also does;
    - Wipe says "from your contact's screen if their BRNR is open", which Block also does [dk-29-block, dk-30-wipe].
  - In a panic, the person has to choose between two red items that do the same thing.
  - The code comment even says "BRNR has no identity to block a person, only a chat to close".
- **Fix:**
  - Merge them into one **End chat for both** (flame icon), with one dialog: "Deletes every message from our server now and closes this chat for both of you. No one can rejoin with this link. Copies or screenshots your contact made stay."
  - If "block" is worth keeping as a word, put it on the Report flow: "Send report and end chat" (see ZUX-12). That's where blocking actually means something.

### ZUX-6: Quick exit lands on the page most likely to give the user away · Major (Medium)
- **Where:**
  - `lib/quickExit.ts` `location.replace("/")`;
  - Settings copy "jump to the start page".
- **Evidence:**
  - After Esc Esc, the screen shows a 96 px ember **BRNR**, "Burner chats for two" and "Start a chat", with the tab titled "BRNR: burner chats for two" [prod-26-after-quick-exit, dk-26].
  - For the shoulder-surf / shared-device person UX-17 was written for, that page is the tell, and it is also what sits in the tab switcher.
  - DV-support sites exit to a neutral third-party page for this reason.
  - The plumbing is right: the code is forgotten, history replaced, the return list hidden. Only the destination is wrong.
- **Fix:**
  - Default to `location.replace("about:blank")`, which is neutral, has no network, and leaves Back unable to restore the chat.
  - Or offer a Settings choice, "Quick exit goes to: a blank page / BRNR's start page".
  - Update the Settings line to match.

### ZUX-7: The header Share button still shares the link after the seat is taken · Minor (Low)
- **Where:** `ChatHeader.tsx` Share icon, always rendered; `handleShare`.
- **Evidence:**
  - In a paired chat, it copies `/c#<code>.24h` and toasts "Link copied" [dk-22-share-after-paired]. Anyone who opens that link gets "This chat already has two people".
  - In the waiting room, the header Share duplicates the CodeCard's **Share link** and "Waiting for your contact" appears twice [dk-06-waiting-queued, lt-03-waiting].
- **Fix:** Render the header Share only while `phase === "waiting"`, or drop it, since the CodeCard owns sharing. "Copy code" stays in ⋮ for anyone who needs the code.

### ZUX-8: "Burns at 07:21 AM" has no day, and every time has a leading zero · Minor (Low)
- **Where:**
  - `MessageList.tsx:101` `clock()`;
  - `MessageBubble.tsx:48` `time()`;
  - `ttlCopy.ts` `endsAtLabel` (all `hour: "2-digit"`).
- **Evidence:**
  - On a 24 h chat, the sr-only (and, at step 3, visible) text says "Burns at 07:21 AM", next to a sent time of "07:21 AM". It means tomorrow, but it reads as now [dk log: "07:20 AM / Burns at 07:20 AM"].
  - In 12-hour locales, `2-digit` gives "07:24 AM", which no clock app shows [all shots].
- **Fix:**
  - Use `endsAtLabel()` for the burn time, so it reads "Burns tomorrow at 7:21 AM".
  - Switch the three formatters to `hour: "numeric"`. 24-hour locales still pad as usual.

### ZUX-9: The burn moment renders as a square ochre slab · Minor (Low)
- **Where:**
  - `MessageList.tsx:196` ghost `<div className="bubble …" style={{ inlineSize: \`${g.size}ch\` }}>`, which gets no `radius()` style and is always one line tall;
  - `ui.css` `burnAway` (sepia + saturate).
- **Evidence:** Mid-burn, a deleted two-word bubble becomes a sharp-cornered, flat mustard bar wider than the bubble it replaces [dk-18-delete-undo-toast, at about 300 ms]. A multi-line message collapses to one line before it fades, so the log jumps. This is the Phase 7 signature moment, and it reads as a rendering glitch.
- **Fix:**
  - Capture the leaving bubble's measured block and inline size and its radius (already computed by `radius(mine, isFirst, isLast)`), and give the ghost those. It still carries no text.
  - Drop `saturate(3)`, since sepia plus a brightness step alone stays in the ember family.

### ZUX-10: The chat header has no top padding on mobile; the code touches the screen edge · Minor (Low)
- **Where:** `ui.css:406` `.chat-header` (no `padding-block`; `min-block-size: 56px`).
- **Evidence:** At 390, the status row wraps (phase · ends · Not verified), the header grows to 73 px, and the h1 sits at `top: 0` [measured; dk-17, lt-15].
- **Fix:** `padding-block: var(--sp-1)`. Optionally keep "Not verified" on the first status line by shortening it to the shield plus "Verify" on narrow screens. The accessible name already carries the full phrase.

### ZUX-11: Start says when messages burn twice in a row · Minor (Low)
- **Where:** `StartPage.tsx` hero body ("…Every message burns within a day.") and `burnLine(ttl)` right under the CTA.
- **Evidence:**
  - On the default timer, the two lines read "Every message burns within a day." and then "Messages burn when the chat ends, 24 hours after it starts." [dk-01-start, prod-26].
  - voice.md says: "If a line only restates the one before it, cut it."
  - At 1440, the hero sentence runs as one 825 px line, twice the 400 px column everything else uses [dk-24-return-list].
- **Fix:**
  - Hero: "Send one link and they join from their browser, without an app or an account." Leave the timer to the line under the button, which changes with the choice.
  - Cap `.start-hero .body-text` at the column width (`max-inline-size: 25rem`).

### ZUX-12: Report leaves you in the chat with the person you reported · Minor (Low)
- **Where:**
  - `ReportModal.tsx` (only Send report / Cancel);
  - `ChatPage.tsx` `handleReportSubmit`, which shows the toast "Report sent. Thanks for flagging it." and nothing else.
- **Evidence:** After reporting a threatening message, the chat stays open and the contact can keep writing. Ending it takes ⋮ → Block → confirm [dk-23-report / lt-23-report]. The report dialog also doesn't say what the explainer says: "We keep those for 30 days, and we can read them."
- **Fix:**
  - Add a second primary action, **Send and end chat**, which sends the report and then calls the existing end-chat path (pairs with ZUX-5).
  - Add one line under the info block: "We keep reports for 30 days."

### ZUX-13: The sender keeps a burned view-once message's text · Minor (Low)
- **Where:** `MessageBubble.tsx`, the `mine` branch. The flag says "Burned", but `msg-text` still renders.
- **Evidence:** After the contact revealed it and it burned, the creator's screen still shows "Burned" over "the address is 12 Ash Lane" until the chat timer ends [dk-14-creator-after-vo, lt-14]. The composer hint says "View once: gone 2 s after they reveal it", but on the sender's side it isn't gone. Someone looking at the sender's screen sees the one message that was meant not to linger.
- **Fix:**
  - Once `burned`, replace the sender's text with "View once · Opened and burned". Signal treats sent view-once media this way.
  - Or keep it, and say so in the hint: "…It stays on your screen."

### ZUX-14: Small copy and flow nits · Minor (Low)
- **Return list.** The note says "Chats opened in Safari stay in Safari." in Chrome too [dk-24]. Write it for whatever browser is in use: "Chats stay in the browser you opened them in."
  - Two rows differ only by times. Add "Started by you" / "You joined" from the seat role. That says nothing about the code.
- **Invite page.** "messages burn when the chat ends, 24 hours after it starts": the joiner can't know when it started (possibly hours ago) [dk-07-invite]. Say "…within 24 hours of when your contact started it."
  - The three facts are centred paragraphs. Left-align them as a short list under a centred heading, so they can be scanned.
- **Leave dialog (timed chats).** It says only "You can't come back to it after leaving." Add what happens to the messages: "Your messages stay until they burn, {time}. To delete them now, end the chat for both instead." [dk-28-leave]
- **Joiner's log.** "You joined the chat." sits above the "Today" separator. Put the separator first [dk-08, burn-dark1440-*].
- **Selection on touch.** Selecting a message near the top leaves it under the sticky header and the toast. Scroll the selected bubble into view (`block: "nearest"`) [lt-15-actions].

---

## Status of 2026-11-06 findings

| # | Status | Evidence |
|---|---|---|
| UX-1 One-action Start | Fixed | dk-01, prod-26; ZUX-11 is a copy follow-up |
| UX-2 Value proposition | Fixed. "without an app or an account", "What our server sees" | dk-02-start-open |
| UX-3 Waiting placeholder / claim warning | Fixed | dk-06 |
| UX-4 iOS keyboard | Changed (`interactive-widget`, `--vvh`); **not device-verified** | needs an iPhone |
| UX-5 Expiry visible | Partly. Glyph on every bubble and countdown shipped, but see ZUX-3 (wrong clock) and ZUX-4 (signal metaphor). Received ramp deliberately not done | burn-* |
| UX-6 Delete without undo | Fixed. Undo toast, 5 s | dk-18 |
| UX-7 Per-bubble ⋯ on touch | Fixed. Tap to select, action bar | lt-15; ZUX-2 is new |
| UX-8 Composer ring | Changed (muted, 2 px offset); still a permanent double ring on desktop, acceptable | dk-08, lt-03 |
| UX-9 Focus box on ended heading | Fixed (`outline: none` measured on the focused h1) | dk-31 |
| UX-10 Join page context | Fixed | dk-07; ZUX-14 nit |
| UX-11 Boot gated on auth | Fixed in code (no boot gate). 429 path not stress-tested | — |
| UX-12 Code case | Fixed | dk-01 |
| UX-13 Explainer limits | Fixed. What burns / What doesn't, not audited | dk-19 |
| UX-14 Join notification | Fixed. Opt-in, honest limit | dk log, waiting-session-dark390 |
| UX-15 QR handoff | Fixed behind "Show QR code" (deliberate security deviation) | dk-04 |
| UX-16 Safety verification | Layout fixed (digits first, fits 390, Copy/QR/Scan). SAS idea open with the e2ee track | dk-20 |
| UX-17 Quick exit / discreet | Shipped. Destination is wrong, ZUX-6 | prod-26 |
| UX-18 No h1 | Fixed (code as h1, "Chat …") | — |
| UX-19 Report styled as danger | Fixed | dk-21 |
| UX-20 View-once banner | Fixed (one line) | dk-10 |
| UX-21 Toast under dialog | Fixed (dialogs have their own status line) | dk-20 |
| UX-22 `translate="no"` | Fixed | source |
| UX-23 CF analytics beacon | Fixed, as far as visible: 0 console errors and no beacon in the HTML on production | prod run |
| UX-24 Join toast | Fixed (joined row) | dk-09 |

---

## Distinctiveness (loupe pass 8)

**Distinctive now:**
- the ember wordmark;
- the mono code that is struck through once used ("Used. No one else can join.");
- the ash ramp on sent bubbles;
- attributed ended screens;
- the invite page's "Someone invited you to a burner chat";
- the What burns / What doesn't explainer.

None of these would fit any other app.

**Still generic or off-message:**
- the burn glyph, which borrows the signal-strength icon (ZUX-4);
- the burn-moment ghost, which looks like a glitch rather than an ember (ZUX-9);
- the paired empty state, which is still a lock icon plus "End-to-end encrypted" (`EmptyState.tsx`). It could say what's specific: "Messages burn {burnLine}. Say hi."

**Slop scan:** clean. There are no gradients, glows, emoji in the UI chrome or uppercase eyebrows, and the accent is used sparingly, as the allowlist test enforces.

## Reworks

No rework warranted. The flows are now right in structure, and every remaining issue is a local fix. ZUX-5 (merging Block and Wipe) is the only change to the conceptual model, and it removes a menu item rather than adding a screen.

## Enhancements (evidence-thin, so few)

1. **The next burn as the header clock** (Purpose). This is ZUX-3 done fully: the chip names the next message to burn ("'first one' burns in 5 min", text hidden in discreet mode). Tapping it scrolls to that message.
2. **Send and end** (Agency). The single exit from a bad chat, from Report (ZUX-12).

## Unverified

- **iOS Safari keyboard and composer** (UX-4): needs a real iPhone.
- **Real IME on macOS/Windows** (ZUX-1): verified with a synthetic `isComposing` keydown, the event real IMEs send. A manual check with Japanese input would confirm it.
- **Server-side expiry to the ended screen**: `page.clock` moves only the client, and the skew re-sync after reconnect cancels it. It is covered by `09-lifecycle`; not re-seen here.
- **200% text and RTL**: not driven this run.
- **429 "BRNR is busy" on Start**: not triggered.
- **Notifications with real permission prompts**: headless was stubbed, as in e2e.
