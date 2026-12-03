# External research: chat UX and the 2025–2026 front-end platform

Written 2026-12-04 for the BRNR web UX overhaul. Scope: what polished messaging apps do (and get wrong), what current design literature says, and which CSS/HTML features can be relied on in late 2026. Every claim carries a source. Where a source was thin or the claim is from general knowledge, it says **unverified**.

Recommendations are at the end (section 4), ranked.

---

## 1. Browser support, late 2026

Status is from the web-features explorer (the data behind Baseline), fetched 2026-12-04, unless noted. "Newly available" means all four engines (Chrome, Edge, Firefox, Safari) ship it; "Limited" means at least one does not.

| Feature | Status | Versions | Source |
|---|---|---|---|
| View transitions, same-document | Newly available since 2025-10-14 | Chrome 111, Firefox 144, Safari 18 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/view-transitions/) |
| View transitions, cross-document (`@view-transition`) | **Limited**, blocked by Firefox for 24 months | Chrome 126, Safari 18.2, Firefox no (bug 1860854) | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/cross-document-view-transitions) |
| View transition types | Firefox 147 shipped SPA types only | | [web.dev Jan 2026](https://web.dev/blog/web-platform-01-2026) |
| `@starting-style` | Newly available since 2024-08-06 (Widely 2027-02) | Chrome 117, Firefox 129, Safari 17.5 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/starting-style/) |
| `transition-behavior: allow-discrete` | Newly available since 2024-08-06 | Chrome 117, Firefox 129, Safari 17.4 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/transition-behavior/) |
| `interpolate-size` / `calc-size()` | **Limited**: Chromium only | Chrome 129; Firefox and Safari no (both positive positions) | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/interpolate-size) |
| Scroll-driven animations | **Newly available since 2026-10-27** | Chrome 115, Safari 26, Firefox 159 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/scroll-driven-animations/) |
| Anchor positioning | Contradictory. web.dev said Firefox 147 (Jan 2026) made it Newly available; the explorer today lists it **Limited** (Chrome 157, Safari 27, Firefox "not supported"), i.e. the feature definition has grown past what Firefox ships. Core `anchor()`/`position-area` works in all three engines; newer sub-features may not. | | [web.dev Jan 2026](https://web.dev/blog/web-platform-01-2026), [explorer](https://web-platform-dx.github.io/web-features-explorer/features/anchor-positioning/) |
| Popover API | Newly available (Widely 2027-07) | Chrome 116, Firefox 125, Safari 17 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/popover/) |
| Invoker commands (`command` / `commandfor`) | All engines; Safari last at 26.2 | Chrome 135, Firefox 144, Safari 26.2. Buttons only. | [caniuse](https://caniuse.com/wf-invoker-commands), [InfoQ](https://www.infoq.com/news/2026/01/html-invoker-commands) |
| `field-sizing: content` | Newly available since 2026-06-16 | Chrome 123, Safari 26.2, Firefox 152 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/field-sizing/) |
| `text-wrap: balance` | Widely available since 2026-11-13 | Chrome 114, Firefox 121, Safari 17.5 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/text-wrap-balance/) |
| `text-wrap: pretty` | **Limited**, Firefox missing | Chrome 117, Safari 26 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/text-wrap-pretty/) |
| Relative color syntax | Newly available since 2024-09-16 | Chrome 125, Firefox 128, Safari 18 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/relative-color/) |
| `color-mix()` | Widely available since 2025-11-09 | Chrome 111, Firefox 113, Safari 16.2 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/color-mix/) |
| `linear()` easing | Widely available since 2026-06-11 | Chrome 113, Firefox 112, Safari 17.2 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/linear-easing/) |
| `dvh`/`svh`/`lvh` | Widely available since 2025-06-05 | Safari 15.4, Firefox 101, Chrome 108 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/viewport-unit-variants/) |
| `interactive-widget` viewport meta | Chromium Android 108+; **iOS Safari ignores it** (through 26.3 per caniuse); Firefox Android partial | | [caniuse](https://caniuse.com/mdn-html_elements_meta_name_viewport_interactive-widget), [Chrome blog](https://developer.chrome.com/blog/viewport-resize-behavior) |
| VirtualKeyboard API (`env(keyboard-inset-height)`) | **Limited**: Chromium only | Chrome 94; no Firefox, no Safari | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/virtual-keyboard/) |
| `:has()` | Widely available since 2026-06-19 | Safari 15.4, Firefox 121 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/has/) |
| Container size queries | Widely available (unverified exact date; Baseline since Feb 2023 by general knowledge) | | not fetched |
| Scroll-state container queries | **Limited**: Chromium only | Chrome 144 listed; no Firefox, no Safari | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/container-scroll-state-queries/) |
| `reading-flow` | **Limited**: Chromium only | Chrome 137 | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/reading-flow/) |
| `prefers-reduced-transparency` | **Limited**: Chromium only; Safari no (through 27), Firefox off by default | Chrome 118 | [caniuse](https://caniuse.com/wf-prefers-reduced-transparency) |
| Scroll anchoring (`overflow-anchor`) | **Not in Safari** (WebKit bug 171099 open; Feb 2026 activity) | | [explorer](https://web-platform-dx.github.io/web-features-explorer/features/overflow-anchor), [WebKit 298514](https://bugs.webkit.org/show_bug.cgi?id=298514) |

Two items matter most for a chat app and are easy to get wrong:

1. **The keyboard.** iOS Safari resizes only the visual viewport when the keyboard opens and ignores both `interactive-widget` and the VirtualKeyboard API. So the composer must be positioned from `window.visualViewport` (resize/scroll events) on iOS. iOS 26 also shipped a regression where `visualViewport.offsetTop` stays non-zero after the keyboard closes, leaving fixed bars misaligned; reports say it recurred in 26.0.1 and may be fixed in 26.1 ([Apple forums 800125](https://developer.apple.com/forums/thread/800125), [824765](https://developer.apple.com/forums/thread/824765)). Status in 26.2+ is **unverified**.
2. **Scroll anchoring.** Chrome and Firefox keep the reading position when content above changes size; Safari does not. A chat log where messages above the fold burn and collapse will jump on Safari unless the app compensates (or uses a bottom-anchored layout such as `flex-direction: column-reverse`; that the trick behaves consistently in all three engines is general knowledge, **unverified** here).

---

## 2. Messaging apps

Each entry lists what is documented, then what it does badly. Visual details I could not source (tail shapes, exact spacing) are marked as observation.

### Signal (desktop)
- **Disappearing messages:** per-chat timer from 30 seconds to four weeks, plus a default for new chats set in Preferences. Each disappearing message shows a countdown icon in the bubble footer. Sent messages start counting at send; received ones at read ([Signal support](https://support.signal.org/hc/en-us/articles/360007320771-Set-and-manage-disappearing-messages), [blog](https://signal.org/blog/disappearing-by-default/)).
- **Typing indicators:** animated dots, user-toggleable under Privacy, sent with sealed sender where possible ([support](https://support.signal.org/hc/articles/360020798451-Typing-Indicators)).
- **Shortcuts:** Ctrl/⌘ + / opens a shortcut sheet, added in v1.29 ([release note](https://newreleases.io/project/github/signalapp/Signal-Desktop/release/v1.29.0-beta.1)). This is the pattern worth copying: one discoverable key that lists the rest.
- **Badly:** safety-number verification. Huber et al. (2016, n=28) found most users could not correctly compare keys; Turner et al. (ARES 2023, n=162) found numeric fingerprint length lowers effective security well below intent; Wu et al. (SOUPS 2019) found users misunderstand the ceremony ([summary of results](https://usenix.org/system/files/soups2021-bailey.pdf), [Turner](https://eprints.whiterose.ac.uk/200111/8/The_Effect_of_Length_on_Key_Fingerprint_Verification_Security_and_Usability_Accepted_Manuscript.pdf), [Kiziloz et al.](https://arxiv.org/html/2306.04574v2)). Lesson: a long digit string is not a UX; if BRNR shows a verification code, make it short, comparable, and optional, and say what a mismatch means.

### WhatsApp Web
- **Disappearing messages:** default timers 24 h, 7 d, 90 d; "Keep in Chat" lets a recipient keep a disappearing message, the sender is notified and can veto ([WhatsApp blog](https://blog.whatsapp.com/keep-in-chat-your-new-sender-superpower), [blog](https://blog.whatsapp.com/more-control-and-privacy-with-default-disappearing-messages-and-multiple-durations)). Screenshots are not blocked or reported ([AOL/Engadget coverage](https://www.engadget.com/whatsapp-lets-you-save-disappearing-messages-152448993.html)).
- **Shortcuts:** an in-app list under Settings › Keyboard shortcuts; key combos differ between web and desktop and third-party lists disagree ([XDA](https://www.xda-developers.com/whatsapp-keyboard-shortcuts/)).
- **Observation (unverified):** bubble tail only on the first bubble of a run; consecutive bubbles from the same sender sit tighter.
- **Badly:** "Keep in Chat" is honest about ephemerality only in one direction. It concedes that the other side can always screenshot, which WhatsApp does not tell users. BRNR should say this plainly rather than imply a guarantee.

### iMessage (iOS 26 / macOS 26)
- iOS 26 added group typing indicators, polls (also in 1:1), and per-conversation backgrounds that can be turned off ([MacRumors guide](https://macrumors.com/guide/ios-26-messages-app), [9to5Mac](https://9to5mac.com/2025/09/17/heres-everything-new-in-the-messages-app-with-ios-26/)).
- Messages took on Liquid Glass controls. Apple's own rule: Liquid Glass is for the navigation/control layer only, never the content layer, and glass should not stack on glass ([HIG Materials](https://developer.apple.com/design/human-interface-guidelines/materials.md), [Adopting Liquid Glass](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass.md)).
- **Badly:** see section 3.1. Chat backgrounds compete with bubble contrast; Apple had to ship an off switch.

### Telegram Web A / K
- Web A is GPL-licensed, open source, an official client at web.telegram.org/a, and uses heavy CSS/Canvas/SVG animation ([README via SourceForge mirror](https://sourceforge.net/projects/telegram-web-a.mirror/)).
- It has a Power Saving setting and per-animation toggles under "Animations and Performance" ([changelog mirror, not official](https://github.com/newton-blockchain/telegram/blob/master/CHANGELOG.md)).
- **Badly:** users reported the app "practically stops working" in Firefox with full animations on ([bug tracker](https://bugs.telegram.org/c/20372)). That an animation-heavy chat client needed a power-saving mode is the case against motion-rich chat UI on the web.

### Discord
- Messages from the same author group under one name/avatar; a forum user reports groups originally broke after an 8-minute gap (**unofficial**). A redesign that put names on more messages and added spacing in compact mode drew sustained complaints ([forum](https://support.discord.com/hc/en-us/community/posts/360056795572), [forum](https://support.discord.com/hc/it/community/posts/360056675452)).
- Lesson: grouping density is a strong habit. Changing it is noticed. Pick a time window (e.g. a few minutes) and keep it.
- Hover action toolbar on messages: not sourced here (**observation**).

### Slack
- Enter-to-send is a user preference; with "send", Shift+Enter is a newline; with "newline", ⌘/Ctrl+Enter sends. A separate setting keeps Enter as newline inside ``` code blocks ([Slack help](https://slack.com/help/articles/115005523006)).
- Lesson: on desktop, Enter sends and Shift+Enter breaks is the expectation; on touch keyboards, Return should insert a newline and the Send button sends (general convention, **unverified** with a source here).

### Beeper
- Rebuilt Android (2024), then iOS and desktop (Feb 2025); relaunched July 2025 with an on-device mode that connects directly to networks, plus a paid tier with Send Later and Incognito ([TechCrunch](https://techcrunch.com/2025/07/16/beepers-all-in-one-messaging-app-relaunches-with-an-on-device-model-and-premium-upgrades/), [9to5Google](https://9to5google.com/2025/02/25/beeper-desktop-ios-new-apps-beta/)). Relevant mainly as evidence that "local-first, instant" is what a 2025 rewrite optimised for: chats cached locally so opening is instant.

### Snapchat (ephemerality)
- Per-chat "Delete Chats": After Viewing or 24 Hours after Viewing; either side can change it and both see a system message saying so. The 24 h clock starts on view, not send. Long-press "Save in Chat" turns a message grey and keeps it ([ScreenRant](https://screenrant.com/snapchat-delete-chat-24-hours-change-setting/), [Snap privacy](https://snap.com/privacy/privacy-by-product)).
- Lesson: ephemeral state changes are announced in the timeline as system lines that both people see. That is the cheapest trust signal there is.

### Session, SimpleX, Wire (privacy-first onboarding)
- **SimpleX:** no user identifiers at all; contact only via a one-time invitation link or QR, optional long-lived address; onboarding asks only for a display name; optional security-code comparison ([App Store](https://apps.apple.com/app/simplex-chat/id1605771084), [guide](https://www.github.com/simplex-chat/simplex-chat/blob/stable/docs/guide/README.md), [Help Net Security](https://www.helpnetsecurity.com/?p=368103)). This is the closest model to BRNR's code/QR/link join.
- **Session:** August 2024 onboarding rewrite renamed "Session ID" to "Account ID" and "Recovery Phrase" to "Recovery Password" for clarity ([Session blog](https://getsession.org/blog/sign-up-in-a-flash-with-sessions-new-onboarding)). Lesson: plain nouns beat protocol nouns, and they changed the words, not the flow.
- **Wire:** not researched in depth; no sourced findings.

### Newcomers 2025–2026
- **Bitchat** (July 2025, Jack Dorsey): Bluetooth mesh, no accounts or phone numbers, random per-session peer IDs, ephemeral by default; launched without an external security review ([9to5Mac](https://9to5mac.com/2025/07/07/bitchat-bluetooth-based-app-jack-dorsey/), [TechTarget](https://www.techtarget.com/news/What-is-Bitchat/872453/)). No hands-on UX review found.

---

## 3. Design and front-end literature

### 3.1 Liquid Glass
- **What Apple says:** glass for controls and navigation only; standard materials for the content layer; use glass sparingly on custom controls ([HIG Materials](https://developer.apple.com/design/human-interface-guidelines/materials.md)).
- **Case against:** NN/g (Raluca Budiu, 10 Oct 2025) — illegible text over busy content, "motion for motion's sake", cramped targets, controls that appear and move by context; "Apple is prioritizing spectacle over usability" ([NN/g](https://www.nngroup.com/articles/liquid-glass/)). User reports of fatigue and partial mitigation via Reduce Transparency ([Apple forums](https://developer.apple.com/forums/thread/811219), [MacRumors](https://www.macrumors.com/2025/09/17/ios-26-liquid-glass-critiques/)).
- **Web-specific case against:** `backdrop-filter` blur is GPU cost on every scroll frame in a chat log (general knowledge, **unverified** benchmark), and the user setting that would let you back off (`prefers-reduced-transparency`) is Chromium-only, so Safari users who turned on Reduce Transparency get the glass anyway ([caniuse](https://caniuse.com/wf-prefers-reduced-transparency)). Copying the look on the web also dates the product to 2025.
- **Verdict for BRNR:** skip glass. At most one opaque-enough frosted bar for the header, with a solid fallback.

### 3.2 Material 3 Expressive
- Google reports 46 studies, 18,000+ participants, and claims users spotted key elements (e.g. a send button) up to 4× faster than in M3; motion is spring-based ([Google Design](https://design.google/library/expressive-material-design-google-research), [Dezeen](https://www.dezeen.com/2025/05/28/google-ushers-in-age-of-expressive-interfaces-with-material-design-update/amp/)).
- **Case against:** all evidence is Google's own, with no published method or replication. The 4× result is a small eye-tracking lab test. Google's own docs tell designers to run usability research "to verify that you haven't gone too far" ([Android dev](https://developer.android.com/design/ui/wear/guides/get-started/benefits)). Take the useful part — a bigger, more distinct primary action — and leave the shape-morphing.

### 3.3 NN/g on motion
- Most UI animation should be 100–500 ms; small feedback (toggles) about 100 ms; larger changes (modals) 200–300 ms; use the shortest duration that isn't jarring; animation should be "unobtrusive, brief, and subtle" ([duration](https://www.nngroup.com/articles/animation-duration/), [microinteractions](https://www.nngroup.com/articles/microinteractions/)).

### 3.4 Springs via `linear()`
- `linear()` is Widely available; generators (Archibald/Argyle) bake spring physics into a point list; you must still set a duration ([Chrome](https://developer.chrome.com/docs/css-ui/css-linear-easing-function), [physics-based easing](https://developer.chrome.com/docs/modern-web-guidance/guides/ui-behaviors/physics-based-easing)).
- **Case against:** a baked curve is not a real spring. Interrupted CSS transitions restart from the current value without carrying velocity, unlike JS spring libraries (general knowledge; Comeau demonstrates the comparison but I could not read his result — [Josh Comeau](https://joshwcomeau.com/animation/linear-timing-function)). Curves are opaque strings that are tedious to retune ([Motion docs, vendor](https://motion.dev/docs/studio-generate-css)). Overshoot on a chat bubble reads as playful; for a product about things burning, a short ease-out may fit better. Use one or two tokens, not a library of springs.

### 3.5 View transitions
- Same-document is Baseline; cross-document is not (Firefox). One field analysis found pageviews with view transitions had slower LCP, correlated with CPU speed, worst on low-end mobile ([corewebvitals.io](https://www.corewebvitals.io/pagespeed/view-transition-web-performance)). WordPress disabled them under reduced motion ([trac 64529](https://core.trac.wordpress.org/ticket/64529)).
- **Verdict:** BRNR is an SPA, so `document.startViewTransition` (React 19 can wrap it) works everywhere for route changes like landing → waiting → chat. Gate it on `prefers-reduced-motion: no-preference`, keep it under ~250 ms, and never put it on every incoming message (each one would snapshot the page).

### 3.6 `@starting-style` + `allow-discrete`, popover, invokers
- Together these give enter/exit animation for popovers and dialogs with no JS state machine, Baseline everywhere. `commandfor` lets a button open a dialog/popover without a click handler (Safari 26.2+; older Safari needs the handler as fallback).
- **Case against:** Safari < 26.2 is still in the wild; the invoker attributes do nothing there, so a JS fallback is still needed for one release cycle or so. Exit animations on top-layer elements are easy to get subtly wrong (focus return, `overlay` property). Low risk otherwise.

### 3.7 `field-sizing: content`
- Auto-growing composer textarea in CSS, Baseline since June 2026 (Firefox 152). Needs `max-height`/`max-block-size` and `min-block-size`. Older Firefox falls back to a fixed-height textarea, which is acceptable.

### 3.8 `interpolate-size` / `calc-size`
- Chromium only. Fine as progressive enhancement for disclosure panels; others jump instantly ([Chrome](https://developer.chrome.com/docs/css-ui/animate-to-height-auto)). Do not design around it.

### 3.9 Scroll-driven animations
- Newly Baseline as of Firefox 159 (27 Oct 2026). **Case against:** the newest Firefox only, so older Firefox users see no effect; scroll-linked decoration in a message log is noise. One legitimate use: a header shadow or "new messages" fade that appears when scrolled away from the bottom.

### 3.10 Anchor positioning
- Use for the message action menu / reaction picker positioned against a bubble. Because the explorer now reports Limited, keep a sane non-anchored fallback (e.g. popover centred or bottom sheet on mobile).

### 3.11 Color: OKLCH, relative color, `color-mix()`
- All Baseline. Deriving hover/pressed/disabled states from one ember token with `oklch(from var(--ember) calc(l + .05) c h)` or `color-mix()` removes hand-picked hex variants.
- **Case against:** OKLCH lightness is perceptual, not WCAG-contrast; you still have to measure contrast for text on ember. Wide-gamut chroma can clip differently across displays (general knowledge, **unverified**). `contrast-color()` became Baseline in 2026 ([web.dev Baseline 2026](https://web.dev/baseline/2026)) but returns only black or white; check the result against the actual token.

### 3.12 Typography
- `text-wrap: balance` is Widely available; use on headings and short empty-state lines. `pretty` is Firefox-less; harmless enhancement for longer copy. Do not put either on message bubbles: balance on a bubble changes its width, and `pretty` costs layout on a long log (general knowledge, **unverified** cost).

### 3.13 Viewport, keyboard, `:has()`, container queries, scroll-state, reading-flow
- `dvh` is safe; use `100dvh` for the app shell. Keyboard handling on iOS still needs `visualViewport` (section 1).
- `:has()` is Widely available: e.g. `.chat:has(.composer textarea:focus)` to collapse chrome while typing, or `:has(.msg--burning)` for state styling without React props.
- Container queries: style bubbles by the log's width rather than the viewport.
- Scroll-state queries and `reading-flow`: Chromium only. Skip.

### 3.14 Accessibility of the message log
- `role="log"` gives an implicit `aria-live="polite"` and does not announce removals by default (`aria-relevant="additions"`), which is exactly right for burned messages; it needs an accessible name ([MDN](https://developer.mozilla.org/docs/Web/Accessibility/ARIA/Reference/Roles/log_role), [W3C ARIA23](https://w3.org/WAI/WCAG22/Techniques/aria/ARIA23.html)). GOV.UK found paraphrased announcements get in the way in long chats; screen readers queue live updates differently ([GOV.UK](https://accessibility.blog.gov.uk/2016/12/09/patterns-for-accessible-webchats/)).
- Apple's reduced-motion guidance: if motion conveys meaning (a status change), replace it rather than remove it ([App Store Connect criteria](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/reduced-motion-evaluation-criteria)). For BRNR: a burn animation becomes a fade or a text marker under reduced motion, not nothing.

---

## 4. Ranked recommendations for BRNR web

Ranked by value to an ephemeral E2EE 1:1 chat divided by cost and risk. Must = do in the overhaul; Should = do if time allows; Skip = argued against.

1. **Composer that follows the iOS keyboard via `visualViewport`** — Must. iOS ignores `interactive-widget` and VirtualKeyboard; iOS 26 has a `offsetTop` regression ([forums](https://developer.apple.com/forums/thread/800125)). Use `100dvh` shell + visualViewport offset on iOS, `interactive-widget=resizes-content` for Android Chrome. Risk: device-specific bugs; needs real-device testing.
2. **Burn and chat-end shown as timeline system lines both sides see** ("Messages burn after 5 min", "Chat ends in 1 h", "Chat ended") — Must. Snapchat announces setting changes to both people; Signal puts a timer on each bubble ([ScreenRant](https://screenrant.com/snapchat-delete-chat-24-hours-change-setting/), [Signal](https://support.signal.org/hc/en-us/articles/360007320771-Set-and-manage-disappearing-messages)). Risk: low.
3. **Per-bubble burn indicator, plus one chat-level countdown in the header** — Must. Signal's per-message icon is the established pattern. Keep it to a small ring/icon, updated at most once a second, not a ticking number on every bubble. Risk: re-render cost; drive it with CSS animation keyed to the expiry time rather than React state per tick.
4. **Honest screenshot copy** — Must. WhatsApp and Snapchat do not block screenshots; a web app cannot either. One line at join: "They can still screenshot. Burned means gone from both devices and our server." Risk: none; omission is the risk.
5. **Message log as `role="log"` with an accessible name; burns not announced** — Must. Default `aria-relevant` already ignores removals ([ARIA23](https://w3.org/WAI/WCAG22/Techniques/aria/ARIA23.html)). Risk: double-announcing if a separate live region also fires.
6. **Bottom-anchored scroll that does not jump when bubbles above burn** — Must. Safari has no scroll anchoring ([explorer](https://web-platform-dx.github.io/web-features-explorer/features/overflow-anchor)). Use a column-reverse log or measure-and-compensate on removal. Risk: column-reverse inverts DOM/visual order for keyboard and screen-reader users; test reading order.
7. **Reduced motion replaces, not removes** — Must. Burn becomes a fade/marker; route transitions become instant. Apple's own criteria ([Apple](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/reduced-motion-evaluation-criteria)). Risk: low.
8. **Enter sends, Shift+Enter newline on desktop; Return = newline on touch** — Must. Slack's documented default and setting ([Slack](https://slack.com/help/articles/115005523006)). Detect touch with `(pointer: coarse)`, not UA. Risk: IME composition — ignore Enter while `isComposing`.
9. **`field-sizing: content` composer with min/max block size** — Must. Baseline June 2026 ([explorer](https://web-platform-dx.github.io/web-features-explorer/features/field-sizing/)). Delete any JS autosize. Risk: older Firefox gets a fixed-height box; fine.
10. **Join flow modelled on SimpleX: code/QR/link, display name only, nothing else** — Must. Single-use invites with no identifiers is the privacy-first norm ([SimpleX](https://apps.apple.com/app/simplex-chat/id1605771084)). Show "waiting for them to join" with the code still copyable. Risk: low.
11. **Connection state as one quiet header line (Connecting / Encrypted / Reconnecting / Peer left)** — Should. Users of an E2EE app need to know whether a message went; keep it text, not a modal. Risk: flicker on brief drops; debounce ~1 s.
12. **Group consecutive messages; tail and timestamp only on the last of a run; fixed time window** — Should. Discord's history shows grouping density is habit and changes draw complaints ([forum](https://support.discord.com/hc/en-us/community/posts/360056795572)). Risk: tail rendering with burning messages (when the tailed bubble burns, the next-last needs the tail) — compute grouping from the live list.
13. **Same-document view transitions for landing → waiting → chat → ended, gated on reduced-motion** — Should. Baseline since Oct 2025 ([explorer](https://web-platform-dx.github.io/web-features-explorer/features/view-transitions/)); measured LCP cost on slow CPUs ([corewebvitals.io](https://www.corewebvitals.io/pagespeed/view-transition-web-performance)). Not per message. Risk: perf on low-end Android.
14. **Popover + `@starting-style` + `allow-discrete` for menus and the end-chat confirm, `commandfor` with JS fallback** — Should. All Baseline; invokers Safari 26.2+. Removes JS open/close state. Risk: focus return and Safari < 26.2.
15. **Derive ember states with OKLCH relative color / `color-mix()` and verify contrast numerically** — Should. All Baseline. Risk: OKLCH lightness ≠ WCAG contrast; ember #FF5C3A on near-black is fine for large UI but check small text.
16. **One spring-ish `linear()` token for bubble entry (~200–250 ms) and one ease-out for exits** — Should. NN/g 100–500 ms range ([NN/g](https://www.nngroup.com/articles/animation-duration/)). Risk: baked springs don't carry velocity when interrupted; keep overshoot tiny or none.
17. **Ctrl/⌘+/ shortcut sheet; Esc closes menus; Up arrow to edit is N/A (no edits) — keep the set small** — Should. Signal's pattern ([release note](https://newreleases.io/project/github/signalapp/Signal-Desktop/release/v1.29.0-beta.1)). Risk: clashes with browser shortcuts; avoid Ctrl+W/T/N.
18. **Typing indicator: three dots, debounced, and a user toggle** — Should. Signal makes it optional for privacy ([Signal](https://support.signal.org/hc/articles/360020798451-Typing-Indicators)). For an anonymous app the toggle matters more. Risk: leaks activity; default on is defensible, off is more on-brand.
19. **Verification code: skip, or make it short and optional** — Skip for now (unless the crypto design requires it). Research shows users fail long-number comparison ([Turner et al.](https://eprints.whiterose.ac.uk/200111/8/The_Effect_of_Length_on_Key_Fingerprint_Verification_Security_and_Usability_Accepted_Manuscript.pdf)). If added later: a few words or emoji, compared out-of-band, with a clear "what a mismatch means".
20. **Liquid Glass / heavy `backdrop-filter`** — Skip. NN/g legibility findings ([NN/g](https://www.nngroup.com/articles/liquid-glass/)); Safari can't honour Reduce Transparency on the web; dates fast.
21. **Scroll-driven decoration, scroll-state queries, `reading-flow`, `interpolate-size` as load-bearing** — Skip (enhancement at most). Chromium-only or newest-Firefox-only; nothing in a 1:1 chat needs them.
22. **Chat wallpapers/backgrounds** — Skip. iMessage shipped them with an off switch; they fight bubble contrast and add nothing to a 24-hour chat.

---

## What was not verified
- Exact tail/spacing conventions in WhatsApp, Telegram, iMessage, and Discord's hover toolbar: observation, no source.
- Wire onboarding and safety-number UX: not researched.
- Whether iOS 26.2+ fixed the `visualViewport.offsetTop` regression.
- The column-reverse scroll trick's cross-engine behaviour and the GPU cost of `backdrop-filter` on long logs: general knowledge, not measured here.
- The anchor-positioning status conflict (web.dev Jan 2026 vs explorer Dec 2026) is unresolved; treat as "core works, newer parts may not in Firefox".
