# BRNR web: UI/UX design and product flow audit (2026-11-06)

**Scope.** I read the code on `main` at a8a66e8 (pages, chat components, `index.css`, `ui.css`, `index.html`, manifest) and drove the live site, https://brnr.ashwinsathian.com, in a separate headless Chrome. I used two browser contexts for the whole create → wait → join → chat → wipe journey, in dark and light, at 390×844 and 1440×900.

- **Method.** I applied Vercel's Web Interface Guidelines (fetched live), the app-screen rules from design-taste-frontend and the ux-copy patterns.
- **Not run.** taste `inspect.mjs`, because it writes `.taste-skill/` into the repo.
- **Screenshots** are in `scratchpad/audit/ux-shots/`; filenames are cited as `[shot]`.
- **Live footprint.** I created 3 throwaway chats on production and wiped all of them. Nothing was reported or blocked.

**Already planned.** I left out everything the open phases (3–8) and Appendices A–C already cover: the room phase, the CodeCard, header chips, emoji removal, one safety dialog, wipe/block/leave dialogs, report UI, log semantics, ttlCopy, Appendix B strings, expiry steps, the burn moment, the return list. A finding notes overlap only where I disagree with the plan or the plan misses something.

**Verdict.** The foundation is now solid: the tokens, contrast and the explicit join page are good, and light/dark parity is genuinely good. The product still reads as "a competent generic chat with an orange wordmark".

- **Trust and comprehension.** The 5-second test half-passes. "Burner chats for two" lands. Two things don't:
  - the strongest selling point (your contact needs no app or account, just a link) is never said;
  - the first decision a stranger is asked to make is a configuration choice.
- **Burner-ness.** Expiry is still invisible during the conversation. That is the one thing that should be everywhere.

---

## Findings

### UX-1: Start leads with a settings decision, not the product · Major (first-run conversion)
- **Where:** Start (`pages/StartPage.tsx:262-306`) [shot m-dark-start, d-dark-start].
- **Evidence:**
  - The first card on screen is a 4-option timer radio group. The primary CTA sits below it.
  - "Join with a code" is a second, equal-weight card with a 12-box input.
  - The result is two stacked form cards. It reads as a settings form, and a stranger has to parse the TTL semantics before knowing what happens.
  - The plan (Phase 5) keeps the RadioGroup in this spot and only moves it "under Start".
- **Recommendation:**
  - One hero action: **Start a chat**.
  - Under it, a single quiet line: "Burns 24 hours after each message · Change". It opens the 4 options inline, or as a sheet.
  - Join becomes one native field that accepts a pasted link or a code ("Have a code or link?").
  - Code entry is a joiner-only task (most joiners arrive by link), so it shouldn't share the hero's weight.
- **Effort:** S–M.
- **Plan:** conflicts with Phase 5's "timer RadioGroup under Start". Keep the RadioGroup semantics, but put it behind a disclosure.

### UX-2: The core value proposition is never stated · Major (comprehension and trust)
- **Where:** Start hero (`StartPage.tsx:256-260`); `index.html` meta/OG.
- **Evidence:**
  - Copy today is "Burner chats for two / No accounts. End-to-end encrypted. Messages gone within 24 hours."
  - Nothing says that the other person only needs the link, with no app and no sign-up. That is BRNR's real wedge: Signal, Session and SimpleX all need an install.
  - Nothing says what the server can and can't see.
  - The plan's replacement tagline, "Two people. One code. Gone within a day.", is itself the "A. B. C." fragment-triplet tell that loupe #40 flagged.
- **Recommendation:**
  - Headline: "Burner chats for two."
  - Sub-line: "Send one link. They don't need an app or an account, and every message burns within a day."
  - Add a 3-line "What our server sees" disclosure (ciphertext, timing, nickname if set). The trust story then comes from specifics, not a lock icon.
- **Effort:** S.
- **Plan:** amends Appendix B "Start tagline".

### UX-3: Waiting-state placeholder is truncated, and the info it carries vanishes on the first keystroke · Major
- **Where:** `ChatPage.tsx:389-395`; `Composer.tsx:118` (rows=1); Appendix B "Composer placeholder (waiting)" [shot flow-dark-1-waiting].
- **Evidence:**
  - At 390px the 1-row textarea shows "Write now. It sends to whoever / joins with your link first" cut mid-line. The auto-resize runs on `text`, never on the placeholder.
  - Once the user types, the warning that the message goes to whoever claims the link first disappears. That is the most security-relevant sentence on the screen.
- **Recommendation:**
  - Placeholder: "Write the first message…"
  - Move the claim-first warning into the CodeCard status line, where it persists.
  - On queued bubbles, keep the meta "Sends when they join".
- **Effort:** S.
- **Plan:** conflicts with the Appendix B placeholder string.

### UX-4: The mobile keyboard handler likely pushes the composer under the iOS keyboard · Major (needs a device check)
- **Where:** `ChatPage.tsx:182-191` (`visualViewport` resize → `window.scrollTo(0,0)`); `index.css:153-171` (`html/body/#root` height 100%); `index.html:5` viewport meta.
- **Evidence:**
  - iOS Safari does not shrink the layout viewport when the keyboard opens. It pans the document so the focused field shows.
  - Scrolling back to 0 on every visual-viewport resize undoes that pan.
  - Nothing sizes `.chat-page` to `visualViewport.height`, so the composer sits under the keyboard, or flickers.
  - Android Chrome has no `interactive-widget=resizes-content`, so `dvh` ignores the keyboard there too.
  - I couldn't verify this headless; it should be tested on an iPhone.
- **Recommendation:**
  - Add `interactive-widget=resizes-content` to the viewport meta.
  - On iOS, set `--vvh` from `visualViewport.height` (and compensate for `offsetTop`) and size `.chat-page` with it, instead of scrollTo.
  - Pad `.chat-column` with `env(safe-area-inset-left/right)` for landscape notches.
- **Effort:** S.
- **Plan:** not covered. Phase 5 "Reflow" checks width only.

### UX-5: Expiry is invisible in the conversation, and the plan only colours sent bubbles · Major (product identity)
- **Where:** `MessageBubble.tsx:296-303` (meta = time + receipt only); Phase 7 "Expiry as material" [shot flow-dark-6-creator-chat].
- **Evidence:**
  - A message shows "23:09" and nothing about when it burns.
  - The plan's 4-step ember→ash colour ramp has three problems:
    - it applies to *sent* bubbles only, though received messages burn on the same clock;
    - it conveys time by colour alone;
    - on a 24h chat, step changes come hours apart.
  - Signal and Telegram secret chats both show a per-message countdown glyph on *every* bubble.
- **Recommendation:**
  - Keep the ramp, but add a shape signal on every bubble's meta: a small burn-down ring that empties, or "burns 14:02" on tap/hover.
  - Add a header countdown, "Burns in 23 h", from `chatEndsAt` and the earliest message.
  - Apply the ramp to received bubbles too, with a panel→ash ramp.
- **Effort:** M.
- **Plan:** extends Phase 7.

### UX-6: "Delete for both" fires instantly from the menu, with no confirm and no undo · Major (destructive)
- **Where:** `MessageBubble.tsx:334-337`.
- **Evidence:** One tap on a long-press menu item irrevocably deletes the message on both sides. The menu opens under the finger after a 500ms long-press, which invites mis-taps. The guidelines' rule applies: destructive actions need a confirm or an undo window.
- **Recommendation:** Hold the delete client-side for 5 s behind an "Message deleted · Undo" toast, then emit it. Wipe and Block keep their dialogs.
- **Effort:** S.
- **Plan:** not covered. Phase 4 handles only chat-level destruction.

### UX-7: The plan's "Message actions" button on every bubble (touch) will clutter the log · Minor/Plan risk
- **Where:** Phase 5 "Message log": "a 'Message actions' button (hover, focus-within, always on `hover:none`)".
- **Evidence:** On phones, an always-visible ⋯ next to every bubble doubles the visual noise of a minimalist chat. No mainstream messenger does this.
- **Recommendation:**
  - On touch, *tap* a bubble to select it. Today a tap does nothing.
  - Selection shows the reaction row plus an action bar that temporarily replaces the composer (the WhatsApp/iMessage pattern). Tap again to clear it.
  - Keyboard: a focusable `<li>` with Enter / Shift+F10.
  - This also satisfies the "not gesture-only" rule.
- **Effort:** M.
- **Plan:** conflicts with Phase 5.

### UX-8: The composer's ember focus ring is the loudest thing on every chat screen · Minor (hierarchy)
- **Where:** `ui.css` `.composer-field:focus-within { outline: 2px solid var(--accent) }`; `Composer.tsx:119` autoFocus on desktop [all chat shots].
- **Evidence:**
  - The field is focused nearly all the time, so a permanent 2px ember ring sits at the bottom of the screen.
  - That breaks the accent allowlist in spirit: the ring is exempt as "focus" but behaves as decoration.
  - Your own sent bubble and the ring compete.
- **Recommendation:** For a textarea that is focused by default, use a border-colour step (`--border-control` → `--text-muted`). Keep the ember outline for `:focus-visible` on buttons.
- **Effort:** S.
- **Plan:** refines the Phase 7 allowlist.

### UX-9: The refusal and ended screens show a big ember focus box around the heading · Minor (visual bug)
- **Where:** `ChatRefusal.tsx:62,69` (programmatic `h1.focus()`, tabIndex −1); `index.css:205` `:focus-visible` [shot flow-dark-16-peer-wiped].
- **Evidence:** When the wipe arrives with no prior pointer input, Chrome treats the programmatic focus as focus-visible. The contact sees "Your contact wiped this chat" inside an orange rectangle.
- **Recommendation:** Add `[tabindex="-1"]:focus { outline: none; }`. Focus still moves for screen readers.
- **Effort:** S.
- **Plan:** not covered.

### UX-10: The join page gives the joiner no context · Major (trust at the most fragile moment)
- **Where:** `pages/JoinPage.tsx:50-79` [shot flow-dark-3-joinpage].
- **Evidence:**
  - The h1 is "Join chat" and the button is "Join chat": the same words twice.
  - The joiner doesn't learn:
    - the timer (the joiner can't choose it);
    - that someone may already have written to them (queued messages);
    - that only one person can join;
    - what BRNR is at all. The link might come from a stranger.
  - There is no privacy link and no explanation of "burner".
- **Recommendation:**
  - h1 "Someone invited you to a burner chat", followed by:
    - the mono code;
    - "Only one person can join. Messages burn within 24 hours. No account needed.";
    - the button "Join this chat";
    - the secondary link "What is BRNR?" (the privacy explainer).
  - Carry the TTL in the fragment (`/c#code.24h`, display-only, not trusted) so it can be shown with no network call. That keeps D5's "nothing before the tap" rule.
- **Effort:** S (copy) / M (TTL in the fragment).
- **Plan:** not covered. Appendix B has no join-page strings.

### UX-11: Boot hard-fails the whole app on any auth hiccup, with no wordmark and no auto-retry · Major (first-run)
- **Where:** `App.tsx:46-69` [shot m-dark-start (first capture)].
- **Evidence:**
  - During this audit, about 9 of roughly 14 fresh contexts within a few minutes got "Can't reach BRNR. / Check your connection and try again." The API was healthy. It was probably the `/auth/burner` rate limit on a shared IP, with parallel auditors as the trigger. A café or carrier NAT would trip the same thing.
  - A first-time visitor sees no BRNR identity at all: just a blame-the-user error.
  - Start is static, yet it's gated on a network call.
- **Recommendation:**
  - Render Start immediately and run `ensureAuth()` lazily on Start or Join.
  - On failure, auto-retry with backoff and show a countdown ("Trying again in 8 s"), keeping the wordmark.
  - Distinguish 429 ("BRNR is busy right now") from offline.
- **Effort:** M.
- **Plan:** Phase 5 "Connectivity" fixes only the boot copy. The structural fix (don't gate Start) is new.

### UX-12: Code case differs between input and display · Minor
- **Where:** `StartPage.tsx:145` (`ch.toUpperCase()`) vs `formatChatCode` lowercase (D4) [shot m-dark-start-badcode vs flow-*-1].
- **Evidence:** The sender sees `4vm6 kbk6 hk55`. The joiner typing it sees `4 V M 6 …`, which reads as a different thing.
- **Recommendation:** Show lowercase everywhere, including the Phase 5 native input (`text-transform:none`), so users can match by eye.
- **Effort:** S.
- **Plan:** add a note to the Phase 5 Start input task.

### UX-13: The burn explainer is generic and silent on what BRNR can't do · Major (honest trust)
- **Where:** `ChatHeader.tsx:220-251` [shot flow-dark-10-burn-explainer].
- **Evidence:**
  - It says "Never more than 24 hours" in a 1h chat.
  - It never says what ephemerality can't stop: screenshots, copy-paste, a phone photo, an unaudited client.
  - Signal and Telegram both state these limits. Saying them is what earns belief in the rest.
- **Recommendation:**
  - Restructure it as "What burns / What doesn't":
    - What burns: messages on our server at {time}; this browser's keys when the chat ends.
    - What doesn't: screenshots or copies your contact makes; a photo of the screen.
  - End with: "Not independently audited."
- **Effort:** S.
- **Plan:** partial. ttlCopy fixes the number; the limits section is new.

### UX-14: Nothing tells the creator when the contact arrives if they're in another app · Major (journey break)
- **Where:** `ChatPage.tsx:162-166` (in-page toast only); no Notification / Badging / title code (grep: 0).
- **Evidence:**
  - The core loop is "share the link to WhatsApp → wait". The creator is *by definition* in another app when the join happens.
  - The plan adds a tab title only, which is invisible on mobile.
- **Recommendation:**
  - After share, offer an opt-in "Tell me when they join". It uses `Notification` while the tab lives, and `navigator.setAppBadge` in an installed PWA.
  - State the limit honestly: "Works while this tab stays open."
  - Push without an account is possible, using a per-seat push subscription that is deleted at `chatEndsAt`. That is a bolder, later step.
- **Effort:** M (local) / L (push).
- **Plan:** extends Phase 3 "Tab title".

### UX-15: Desktop waiting room wastes the screen; no QR handoff · Minor → Bold
- **Where:** [shot d-dark-chat-waiting]; Appendix C CodeCard has no QR.
- **Evidence:**
  - At 1440, a 45rem column floats in black, with a small code card in its middle.
  - The most common desktop case is "I'm on my laptop, they're on their phone (or across the table)".
  - The landscape notes already list a screenshot-safe QR as frontier.
- **Recommendation:**
  - The CodeCard gains a QR of `/c#code`, shown by default at ≥40rem and behind a "Show QR" button on mobile.
  - It burns, greys out or strikes through when the seat fills (ties to the code lifecycle).
- **Effort:** S–M (a QR encoder is a small dependency or a ~150-line inline SVG encoder).
- **Plan:** extends Phase 3 CodeCard.

### UX-16: Safety verification by reading 60 digits won't be done · Major (security UX)
- **Where:** `ChatPage.tsx:485-507`; Phase 4 SafetyNumberDialog [shot flow-dark-9-safety].
- **Evidence:**
  - 12×5 digits read aloud takes about 45 s. Studies cited in the loupe landscape show low unprompted verification.
  - On mobile the dialog's digits fall below the fold at 844px.
  - Both safety dialogs open with a redundant "End-to-end encrypted / Only you and your contact can read" block that pushes the digits down.
- **Recommendation:**
  - Near term: drop the info block; show the digits first; add "Copy" (for comparing over another channel) and a QR scan option (Signal's flow) for in-person use.
  - Bold: ask the crypto owner about a commitment-based short authentication string (ZRTP-style). Committing to keys before reveal makes a 4–5-word phrase safe against the grinding attack loupe #17 found. That would make verification something people actually do.
- **Effort:** S (layout) / L (protocol).
- **Plan:** Phase 4 keeps 60 digits as the only path. Flag the SAS idea to the e2ee track.

### UX-17: No discreet or quick-exit affordance for a burner product · Major (audience fit)
- **Where:** none exists.
- **Evidence:**
  - People who choose a burner chat include some for whom being *seen* reading is the threat: shoulder-surfing, a shared device, an abusive partner.
  - DV-support sites ship "Quick exit"; Confide ships "wand" reveal-to-read.
  - BRNR shows full plaintext at rest and leaves it in the tab switcher.
- **Recommendation:**
  - **Quick exit:** Esc ×2, or a header action, uses `location.replace` to a neutral page and clears the in-memory log.
  - **Private view:** an optional chat-level toggle. Bubbles are blurred at rest, revealed while pressed or hovered, and the page blurs on `visibilitychange`/`blur`, which also hides content from task-switcher snapshots on most browsers.
  - Both are on-brand and distinctive.
- **Effort:** M.
- **Plan:** new.

### UX-18: The page has no h1 on Chat, and the header is not a landmark title · Minor (structure)
- **Where:** `ChatHeader.tsx:105-136` (code in a `<div>`); `ChatPage.tsx` (no h1 except the outdated screen).
- **Evidence:** Screen-reader users land on a page with no heading. The taste app-screen rule ("every screen has one h1") fails.
- **Recommendation:** Make the h1 the chat name or phase ("Chat 4vm6 kbk6 hk55", visually the mono code).
- **Effort:** S.
- **Plan:** not in the Phase 5 list.

### UX-19: "Report" is styled as destructive in the message menu · Minor
- **Where:** `MessageBubble.tsx:339-342` (danger) [shot flow-dark-11-msgmenu].
- **Evidence:** Report reads as pink and alarming, next to "Copy text". Report isn't destructive, and danger colour devalues the real destructive items.
- **Recommendation:** Neutral styling, after the separator.
- **Effort:** S.
- **Plan:** Appendix C groups Report with destructive actions; amend it.

### UX-20: View-once banner layout and copy weight · Minor
- **Where:** `Composer.tsx:84-92` [shot flow-dark-12-viewonce].
- **Evidence:** A centred two-line paragraph with a floating flame icon and an underlined Cancel sits above the composer. It uses 100px of vertical space every time view-once is armed.
- **Recommendation:**
  - Arm state is the pressed flame plus an ember-tinted field border, with the placeholder "View once message…".
  - Show the explanatory sentence only the first time, then a "?" link to it.
- **Effort:** S.
- **Plan:** not covered (Appendix B keeps the full sentence).

### UX-21: Wipe step-2 instruction toast renders under the dialog's backdrop · Minor
- **Where:** `ChatPage.tsx:206-215` [shot flow-dark-14-wipe-step2].
- **Evidence:** "Tap again to wipe it for both of you" sits dimmed behind the modal overlay.
- **Recommendation:** Covered by the Phase 4 single-confirm dialog. Make sure no toast is ever emitted while a dialog is open (Appendix C says so; enforce it in `useToast`).
- **Effort:** S.
- **Plan:** covered.

### UX-22: Translation and locale hygiene · Minor
- **Where:** wordmark, codes, safety digits.
- **Evidence:** No `translate="no"`. Chrome auto-translate will mangle "BRNR", codes and digit groups. That is dangerous for verification.
- **Recommendation:** Put `translate="no"` on `.wordmark`, `.mono` code and safety elements.
- **Effort:** S.
- **Plan:** new.

### UX-23: A Cloudflare Web Analytics beacon is injected, and CSP-blocked · Minor (trust consistency)
- **Where:** live network log: `static.cloudflareinsights.com/beacon.min.js` → blocked by CSP.
- **Evidence:** The privacy page says "No third-party analytics". The beacon doesn't run, but anyone reading the devtools console sees an analytics request attempted.
- **Recommendation:** Turn off Web Analytics / RUM for the zone in the Cloudflare dashboard. This is an owner step.
- **Effort:** S.
- **Plan:** new (also relevant to the security auditor).

### UX-24: The join toast sits over the first message row and lingers · Minor
- **Where:** `ChatPage.tsx:162-166`; `.toasts` top position [shot flow-dark-5/6].
- **Evidence:** The toast is still visible about 4 s later, covering the date separator.
- **Recommendation:** Phase 3's joined *row* should replace the toast, not sit beside it. Delete the toast in the same change.
- **Effort:** S.
- **Plan:** implied by Phase 3; make it explicit.

---

## Generic vs distinctive (taste read)

**Distinctive today:**
- the ember wordmark;
- mono lowercase codes;
- the burn vocabulary;
- the attributed ended screens ("Your contact wiped this chat" is good).

**Generic today:**
- the two-card form Start;
- the lock-icon empty state (loupe's "lock as the whole trust story", still live in `EmptyState.tsx:22`);
- the stock bubble chat with time-only meta;
- a centred column on a black field on desktop.

**What the plan adds:** the CodeCard lifecycle and the ash ramp are the right signature moves.

**What it lacks:**
- expiry as a *visible clock*: shape and countdown, not only tint (UX-5);
- an identity moment for the *joiner* (UX-10).

**Peers have, BRNR lacks:**

| Feature | Peer |
|---|---|
| Per-bubble timer glyph | Signal, Telegram |
| QR verification | Signal |
| Reveal-to-read | Confide |
| Notification on join | everyone |
| Quick exit | DV sites |
| Honest limits screen | Signal |

**Zero-install advantage.** BRNR has one peers don't: the contact needs no install. It isn't marketed anywhere (UX-2).

## Top 5 bold moves (ranked)

1. **Make the burn visible everywhere.**
   - A header countdown ("Burns in 23 h").
   - A per-bubble burn-down glyph on *both* sides, plus the plan's ash ramp.
   - The 600ms burn on expiry.
   - This turns the product's promise into its interface (UX-5).
2. **Rebuild Start around one action and the wedge.**
   - "Start a chat" as the hero, with the timer behind a one-line disclosure.
   - A paste-anything join field.
   - The line "They don't need an app or an account", plus a 3-line "what our server sees" (UX-1, UX-2, UX-11).
   - Render Start without waiting on auth.
3. **Make the join moment the trust moment, on both sides.**
   - The joiner gets a contextual invite page (UX-10).
   - The creator gets an opt-in "tell me when they join" notification and badge (UX-14).
   - Both get the joined row with verification (UX-16). Push for SAS-phrase verification so people actually verify.
4. **Private view + quick exit.** Blur-at-rest/press-to-read and Esc-Esc exit (UX-17). It is the most on-brand feature BRNR could ship, and no web peer has it.
5. **CodeCard as a physical object.**
   - The QR handoff on desktop (UX-15).
   - It strikes through when used and burns when the chat ends.
   - The claim-first warning lives on it permanently (UX-3).
   - This is the signature element the Ash & Ember direction promised.
