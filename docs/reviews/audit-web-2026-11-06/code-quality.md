# BRNR web: architecture, React quality, bundle and over-engineering audit

Auditor dimension: architecture / React / bundle / over-engineering. Repo read-only. Main @ a8a66e8.
Skills applied: vercel-react-best-practices (rerender-*, bundle-*, rendering-*), vite (Vite 8 / Rolldown), ponytail-audit, engineering:tech-debt.

Evidence gathered:
- A scratch build: `npx vite build --outDir …/scratchpad/build-analysis` (live `dist/` untouched).
- `npx knip`.
- `npx eslint` with a strict config kept in the scratchpad (`eslint.strict.mjs`): `react-hooks` flat/recommended plus `typescript-eslint` recommendedTypeChecked.
- `tsc --noEmit` is clean, and so is the repo's own `eslint src`.
- zod sizes measured with rolldown.

**Important context:** the live `brnr-web/dist` is from 27 Oct. It predates #26 (`brnr-e2ee` from npm). A build of main today gives a different chunk layout; see CQ-4.

## Findings

Severity: **High** = user-visible bug or something blocking the next phases. **Med** = real cost (perf, bytes, maintenance). **Low** = cleanup.

---

### CQ-1 · High (bug) · View-once timer restarts on every ChatRoom render
- **Where:** `src/pages/ChatPage.tsx:353` (`onBurn={(id) => burnMessage(id)}`) and `src/components/chat/MessageBubble.tsx:97-125`.
- **Evidence:** `onBurn` is a new function on every render, and it sits in the view-once effect's deps. Every re-render of ChatRoom therefore tears down the IntersectionObserver and clears the 2 s timer; the new observer then starts the timer from 0 again. Events that re-render ChatRoom:
  - peer TypingStart / TypingStop
  - Presence
  - MessageSeen
  - any new message
  - toasts
  - the near-bottom toggle on scroll

  So while the contact keeps typing or sending, more often than every 2 s, a view-once message never burns. That breaks the D13 promise ("deleted 2 seconds after it shows").
- **Change:**
  - Pass `onBurn={burnMessage}` (it is stable).
  - In the bubble, wrap the call in `useEffectEvent` (React 19.2) so the effect depends only on `msg.messageId`, `msg.plaintext` and `mine`.
  - Add one vitest/e2e check: re-render the bubble during the 2 s window, and it still burns at about 2 s.
- **Effort:** S
- **Plan overlap:** none. Phase 7 "Burn moment" touches this effect; fix it first.

### CQ-2 · High (architecture) · `useChatSession.ts` is a 1053-line closure graph: 20 refs, 17 `useCallback`s, one 280-line effect
- **Where:** `src/hooks/useChatSession.ts`.
  - Refs: 194-223.
  - The connection effect is 475-757, and its deps array lists 11 callbacks (line 757). It relies on the comment "processEnvelope etc. are stable per chatId".
- **Evidence:**
  - The state that matters lives in refs: `readyRef`, `stoppedRef`, `seatRef`, `selfIdRef`, `peerRef`, `messagesRef`, `skewRef`, `plaintextRef`, `pendingRef`, `queueRef`, `maintainRef`, `flushingRef`, `flushAgainRef`, `earlyRef`, `stopRef`, `hiddenIdsRef`, `lastBundleRequestRef`, and more.
  - React state is a mirror of those refs (`update()` keeps `messagesRef` in step, line 228).
  - Every action is a `useCallback` only so that the big effect does not reconnect. If one dependency stops being stable, the socket reconnects on every render, and nothing catches it (exhaustive-deps would be satisfied).
  - Inside the effect, socket handling (hello, retries, revive, wake), E2EE plumbing (decrypt queue, maintain, bundle throttling), state transitions and lifecycle (lock, stop, reload) are interleaved.
  - **The hook has zero unit tests.** Only its pure helpers are tested (`messageMerge`, `sendQueue`, `refusal`); everything else is covered only by e2e.
  - Phase 3 (`roomPhase`, joined moment, tab title) and Phase 4 (verify, D9 and Leave UI) will both add to this file.
- **Change:** move the logic out of React. Target layout (4 files, about 750 lines in total, with no change in behaviour):

  ```
  src/chat/
    state.ts      ChatState, Action union, pure reducer(state, action) + selectors
                  (roomPhase from Phase 3 becomes a selector here). Vitest transition table.
    socket.ts     connectChatSocket({chatId, selfId, bundle, seat, onEvent}):
                  socket.io lifecycle, acked hello with auth/device retry, revive/wake,
                  `ready` gating, early-event buffer (P-A5), typed `ack<T>(event, payload, ms)`.
                  No React. Testable with a fake socket.
    session.ts    class ChatSession: owns socket.ts + the E2EE pipeline (serial decrypt
                  queue, plaintext cache, pending map, maintain chain, bundle throttle)
                  + outbox (sendOne/flush/retry over lib/sendQueue.ts) + seat lock +
                  timers (expiry, chatEndsAt). Plain fields, not refs; methods, not
                  useCallback. subscribe()/getSnapshot() over the reducer state.
  src/hooks/useChatSession.ts (~40 lines)
                  const s = useMemo(() => new ChatSession(chatId), [chatId]);
                  useEffect(() => s.start({ steal }) /* returns dispose */, [s, steal]);
                  return [useSyncExternalStore(s.subscribe, s.getSnapshot), s];
                  + useChatSelector(s, sel) so typing/presence don't re-render the log.
  ```

  What this removes:
  - all 17 `useCallback`s and 20 refs
  - the deps-array fragility
  - the `messagesRef` mirror
  - `stopRef`, which only exists so a second effect can call into the first (line 488)

  Action identity becomes stable for free, which is a precondition for CQ-3.

  Ponytail note: start with `state.ts` and `session.ts` only. Split `socket.ts` out only if `session.ts` grows past about 400 lines.
- **Effort:** L (2–3 d). The 09-lifecycle e2e suite is the safety net.
- **Plan overlap:** Phase 2 delivered "useChatSession rewrite, part 1". No part 2 is planned. Do this **before or with Phase 3**, so that `roomPhase.ts` lands as a reducer selector and not as more refs.

### CQ-3 · Med (perf) · The whole message log re-renders on every typing, presence, seen, toast or scroll-threshold change; each bubble mounts its own Menu
- **Where:**
  - `ChatPage.tsx:340-362`
  - `MessageBubble.tsx` (no `memo`)
  - `Menu.tsx` (4 effects per instance)
- **Evidence:**
  - `MessageBubble` is not memoised, so every ChatRoom render re-renders all N bubbles.
  - Several props are new on every render:
    - `onReact={(emoji) => sendReaction(…)}`
    - `onBurn={…}`
    - `reactions={… ?? []}` (a new array)
  - `peerSeenMessageId` goes to every bubble, so one receipt re-renders all of them.
  - Each bubble mounts:
    - a full `<Menu>` (a popover `div` with all items, 4 `useEffect`s, a `toggle` listener)
    - two IntersectionObservers (view-once and read receipt)
  - `isPeerTyping` lives in the same state object as `messages`.
  - The expiry effect (`useChatSession.ts:760`) recomputes over all messages and resets its timer on every message patch. A send makes 3 patches.
- **Change:**
  1. `export const MessageBubble = memo(…)`, with stable props:
     - actions take ids: `onReact(emoji, messageId)`, `onBurn = burnMessage`
     - `const EMPTY: string[] = []`
     - pass `seen={msg.messageId === peerSeenMessageId}`, not the id itself
  2. **One shared message Menu** at the log level, opened with `{messageId, anchorEl}`. This removes N popovers and 4N effects. It also matches Phase 5's single "Message actions" button.
  3. One shared IntersectionObserver for receipts and view-once (a `data-id` on each bubble, and a Map of callbacks), or simply keep the per-bubble observers once CQ-1 is fixed.
  4. After CQ-2, subscribe `TypingIndicator` and the header to their own slices.
  5. Optional: `content-visibility: auto` on `.msg`. Not worth it at today's sizes.
- **Effort:** M
- **Plan overlap:** Phase 5, "Message log … Message actions button". Build the shared Menu there.

### CQ-4 · Med (bundle) · The `crypto` chunk group regex is stale since #26, so the E2EE library and zod land in the app chunk
- **Where:** `vite.config.ts:62`, `{ name: "crypto", test: /…(@brnr[\\/]e2ee|@noble)[\\/]/ }`.
- **Evidence:** the package is now `brnr-e2ee`, not `@brnr/e2ee`.

  | Chunk | Live dist (27 Oct, old package) | Main today |
  |---|---|---|
  | `index` | 113.9 kB | **243.7 kB** (72.5 kB gz) |
  | `crypto` | 174.8 kB | 50.7 kB (only `@noble`) |

  The `index` chunk today contains `brnr-e2ee` plus zod (314 `_zod` hits). Total bytes are the same, but every app-code deploy now invalidates about 125 kB of rarely-changing library code in the cache. **The next deploy silently changes the chunk layout.**
- **Change:** `test: /[\\/]node_modules[\\/](brnr-e2ee|@noble|zod)[\\/]/`. Optionally add an assertion in CI that `index-*.js` stays under about 130 kB.
- **Effort:** S
- **Plan overlap:** none.

### CQ-5 · Med (bundle) · `brnr-e2ee` pulls in full zod v4 (classic API): about 93 kB min / 25 kB gz
- **Where:** `node_modules/brnr-e2ee/dist/chunk-*.js` (`import { z } from 'zod'`). It uses only `strictObject`, `literal`, `array`, `string`, `union`, `tuple`, `number` and `enum`.
- **Evidence:** measured with rolldown on that exact schema shape:

  | Import | Min | Gz |
  |---|---|---|
  | classic `zod` | 93.1 kB | 25.2 kB |
  | `zod/mini` | 20.0 kB | 6.4 kB |

  zod is also a nested copy in `brnr-e2ee/node_modules/zod` (4.6.6).
- **Change:** in the brnr-e2ee repo, switch to `import * as z from 'zod/mini'`. The API is functional: `z.strictObject` is the same, and `.parse` becomes `z.parse(schema, x)`. Publish 1.1.1. That saves about 73 kB min / 19 kB gz on every first load, which is more than socket.io and lucide combined.
- **Effort:** M (lib change, release, bump)
- **Plan overlap:** none. The lib is owned in its own repo (MEMORY: implement in its own session).

### CQ-6 · Med (PWA) · Precache is 1282 KiB in 39 entries; about 45% of it is never used
- **Where:** `vite.config.ts:16` (`globPatterns` includes `png,woff`), and `src/index.css:2-4` (`@fontsource/plus-jakarta-sans/400.css` etc. pull in every subset).
- **Evidence** (from the scratch build's `sw.js`):
  - **Icons: 389 KB.** `icon-512.png` and `icon-maskable-512.png` are about 190 KB each, unoptimised. The `icon-source*.svg` files are precached too. The browser fetches manifest icons at install time; the service worker never needs them.
  - **`.woff` fallbacks: 139 KB.** They are never used with the chrome123 / safari17.5 floor (woff2 everywhere).
  - **Vietnamese + latin-ext woff2: 45 KB.** These only fetch at runtime when unicode-range matches, but precache fetches them all.
- **Change:**
  - `globPatterns: ["**/*.{js,css,html,woff2}", "favicon.svg"]` and `globIgnores: ["icons/**"]`
  - Import `@fontsource/plus-jakarta-sans/latin-{400,600,800}.css`. Add `latin-ext` only if nicknames in other European scripts matter; the fallback font covers them otherwise.
  - Run `oxipng -o max` or pngquant on the 512 PNGs (usually 20–40 KB each).
  - Result: about 700 KiB precache, roughly −580 KiB on every install and update.
- **Effort:** S
- **Plan overlap:** none (Phase 6 touches the manifest only).

### CQ-7 · Low (delete) · Workbox `runtimeCaching` is three no-op rules, plus empty callbacks
- **Where:** `vite.config.ts:20-39` and `src/main.tsx:26-28`.
- **Evidence:**
  - With no matching route, the request goes to the network, so `NetworkOnly` for the API and for `/socket.io` is the same as having no rule. WebSockets never pass through the service worker anyway.
  - The font `CacheFirst` rule duplicates precache: fonts are self-hosted and already precached. Its comment says so.
  - `onOfflineReady() {}` is empty.
- **Change:** delete the `runtimeCaching` block and `onOfflineReady` (about −22 lines). Keep `navigateFallbackDenylist`.
- **Effort:** S
- **Plan overlap:** none.

### CQ-8 · Med (bug + duplication) · The update banner reloads before SKIP_WAITING is posted; two hand-rolled update paths
- **Where:**
  - `src/App.tsx:103-109`
  - `src/hooks/useChatSession.ts:154-168` (`reloadIntoNewVersion`)
  - `src/main.tsx:18-39`
- **Evidence:** in `UpdateBanner`, `getRegistration().then(postMessage)` is async, but `window.location.reload()` runs synchronously right after it. The page usually reloads before the message is sent; the waiting worker keeps waiting, and the banner comes back. `registerSW()` already returns `updateSW(reload)`, which does postMessage, then `controlling`, then reload correctly. It is never used.
- **Change:** in `main.tsx`, `const updateSW = registerSW({ onNeedRefresh: () => dispatchEvent(…) })`, and export it (or keep it on `window`). Then:
  - `UpdateBanner` calls `updateSW(true)`.
  - `reloadIntoNewVersion` becomes "await `registration.update()`, then `updateSW(true)`", keeping its 60 s anti-loop guard.
  - Both live in one `lib/swUpdate.ts`.
- **Effort:** S
- **Plan overlap:** Phase 2 CLIENT_OUTDATED (done). This consolidates it.

### CQ-9 · Med (effect misuse) · Errors are passed to the page as state, then toasted from an effect
- **Where:**
  - `ChatPage.tsx:163-180`
  - `useChatSession.ts:424, 588, 716`
- **Evidence:** `lastErrorCode` is set and only cleared on the next successful hello. Two consequences:
  - A **second** RATE_LIMITED never toasts, because the value did not change.
  - Any later `status` change while the code is still `RATE_LIMITED` (for example, going to `error`) shows the rate-limit toast again.

  `peerJoinedAt: number` exists only to fire a toast. These are events modelled as state (rerender-move-effect-to-event).
- **Change:** the session emits notices: `new ChatSession(chatId, { onNotice })`, or a `notice: {code, seq}` in state that ChatPage consumes with `useEffectEvent`. Then delete `peerJoinedAt` and `lastErrorCode` from `ChatSessionState`.
- **Effort:** S (falls out of CQ-2)
- **Plan overlap:** Phase 5 Connectivity ("chat connection toast is removed") and Phase 3 "Joined moment" (which replaces the toast with a log row). Fold this in there.

### CQ-10 · Low (effect misuse) · 8 × `set-state-in-effect`: derived or reset state done in effects
- **Where** (all flagged by `react-hooks` 7 recommended, which is not enabled; see CQ-11):

  | Location | Change |
  |---|---|
  | `ChatHeader.tsx:71-73` (`safetyCode`) | Compute inline: `const safetyCode = safetyGroups ? safetyCodeFromGroups(safetyGroups) : null`. |
  | `Composer.tsx:29-31` (`burnMode` reset) | Derive `const viewOnce = burnMode && !viewOnceDisabled`. |
  | `SettingsDrawer.tsx:54-56` (draft reset) | Mount the body only while open, or use `key={String(open)}`. |
  | `ReportModal.tsx:59-67` (5 resets + snapshot, with an `eslint-disable`) | Same: mount only while open, so state initialises fresh; snapshot via `useState(() => getReportableMessages())`. |
  | `ChatPage.tsx:146-152` (`setJumpVisible`) | Derive `jumpVisible` from an "unseen since scrolled up" counter; make `isNearBottom` a ref so scroll never re-renders the log. |
  | `useChatSession.ts:486` (`setState(initialState())`) | Redundant: `ChatRoom` is already `key={chatId}`. Only `steal` needs a reset, and CQ-2 handles that. |
  | `useConnectivity.ts:87, 101` | Acceptable (countdown). |

- **Effort:** S
- **Plan overlap:** none.

### CQ-11 · Med (tooling) · ESLint runs 2 rules out of the React 19 / TypeScript recommended sets
- **Where:** `eslint.config.mjs:26-29` enables only `rules-of-hooks` and `exhaustive-deps`, and uses `tseslint.configs.recommended`, which has no type information.
- **Evidence:** with `reactHooks.configs.flat.recommended` plus `tseslint.configs.recommendedTypeChecked`, `src/` reports 26 issues:

  | Count | Rule | Locations |
  |---|---|---|
  | 8 | `set-state-in-effect` | CQ-10 |
  | 4 | `no-floating-promises` | `App.tsx:105`, `openChat.ts:13` (`navigate()` returns a promise in RR7), `ChatPage.tsx:198`, `JoinPage.tsx:25` |
  | 3 | `no-misused-promises` | `ChatPage.tsx:299, 447`, `JoinPage.tsx:45` |
  | 6 | `no-unnecessary-type-assertion` | e.g. `MessageBubble.tsx:335, 340` (`onDelete!`, `onReport!`) |
  | 3 | `unbound-method` | `usePreferences.ts:14-16` (works today only because the store is a closure, not `this`) |

  There are also 2 `eslint-disable react-hooks/exhaustive-deps` (`Menu.tsx:80`, `ReportModal.tsx:67`); `useEffectEvent` replaces both.
- **Change:** adopt both presets, fix the 26, and keep CI (`turbo run lint`) failing on them. Optionally enable the React Compiler; the `react-hooks` 7 rules are its linter. Check plugin-react 6's Babel/compiler preset against current docs first. After CQ-2 it would make CQ-3's manual `memo` unnecessary.
- **Effort:** S–M
- **Plan overlap:** none.

### CQ-12 · Low (delete) · Dead code and unused exports
Each item, with its location and what to do:
- `DecryptedMessage` "@deprecated" alias, used 3× (`useChatSession.ts:63-64`, `ChatPage.tsx:6, 29, 54`, `MessageBubble.tsx:5, 11`): use `ChatMessage`.
- `ConnectionStatus`: exported but unused (knip), and re-declared in `ChatHeader.tsx:10`. Export it once and import it.
- `ChatHeader` prop `onShareCode` (`:25`): never passed. Delete it.
- `preferencesStore.reset()` (`state/preferences.ts:53-57`): unused. Delete it.
- knip unused exports:
  - `clearTokens`: internal only, so un-export it.
  - `TOAST_MIN_MS` and `ToastKind`: un-export them.
  - `probeConnectivity`: keep it; Phase 5 uses it.
- Test-only code shipped in production:
  - `WebKeyStore.crashAt`, `Crash`, `CrashPoint` and the `crash()` checks on every `putSession` (`crypto/e2ee/store.ts:25-33, 72-76, …`)
  - `resetForTests` (`crypto/e2ee/index.ts:212`)
  - `formatSafetyEmojis` (`safetyCode.ts:37`), used only in its own test

  Move the crash injection into a test subclass (`class CrashingStore extends WebKeyStore`) in `store.test.ts`.
- `lib/chatCode.ts:13` re-exports `normalizeChatCode` from contracts (a barrel hop). Import from `@brnr/contracts` directly.
- `/start` route (`App.tsx:77`): an alias only e2e uses. Make it `<Navigate to="/" replace/>`, or keep it and say so.

Net: about −60 lines.
- **Effort:** S
- **Plan overlap:** Phase 1 "Deletions" is done; these are new.

### CQ-13 · Low (duplication)
- `req<T>(IDBRequest)` appears twice: `crypto/e2ee/index.ts:80` and `store.ts:34`. Export it from `store.ts`.
- The pattern `(await socket.timeout(MS).emitWithAck(E, p).catch(() => null)) as X | null` appears 5 times: `useChatSession.ts:282, 416, 558, 888, 906`. Replace it with one typed `ack<E>(event, payload, ms)` helper (it goes into `socket.ts` in CQ-2).
- `Math.min(wait, 2 ** 31 - 1)` appears twice (`:768, 779`); it belongs in a `setTimeoutClamped` helper.
- In ChatHeader, the "copied" `setTimeout` appears twice (`ChatHeader.tsx:92, 100`) and is never cleared on unmount.
- Safety-number dialog: 2 copies (`ChatPage.tsx:485-507`, `ChatHeader.tsx:189-218`), with different copy. **Planned in Phase 4** (one `SafetyNumberDialog`).
- TTL copy: 2–3 maps (`ChatHeader.tsx:13`, `StartPage.tsx:178, 185`). **Planned in Phase 6** (`lib/ttlCopy.ts`).
- **Effort:** S
- **Plan overlap:** as noted.

### CQ-14 · Low (types) · The socket boundary is untyped: handlers annotate payloads by hand, acks are cast
- **Where:** `useChatSession.ts:633-724`, with each `socket.on(E, (p: SomePayload) => …)` typed manually, plus 5 `as … | null` ack casts. Also `seatRef.current!` (`:534`), `m.clientMessageId!` (`:455`), `m.plaintext!` (`:948`), and `(e as ToggleEvent)` (`Menu.tsx:54`).
- **Evidence:** nothing ties `ChatEvents.X` to its payload type. A contracts change compiles fine and breaks at runtime.
- **Change:** in `@brnr/contracts`, export `ServerToClientEvents` and `ClientToServerEvents` maps (keys from `ChatEvents`), and use `Socket<ServerToClientEvents, ClientToServerEvents>`. socket.io-client 4 infers handler args and `emitWithAck` return types from these. This removes about 15 annotations and casts, and the server gateway can share the same maps. Replace the `!`s with narrowing (`if (!msg.clientMessageId) continue`).
- **Effort:** M (crosses contracts and api)
- **Plan overlap:** none.

### CQ-15 · Low (React 19 adoption) · Hand-rolled pending/error state where 19.x primitives exist
- **`useActionState`** removes the manual pending/error flags here:
  - StartPage `checking` / `creating` / `createError` / `codeError` (`StartPage.tsx:200-206`): two `useActionState`s, with a native `<form action>` for Join, which also gives Enter-to-submit for free.
  - ReportModal `submitting` / `error`.
  - ChatPage `wiping` / `blocking`.
- **`<title>` hoisting** for Phase 3's tab titles ("Waiting · BRNR", "(n) BRNR"): render `<title>` inside ChatRoom instead of `document.title` effects.
- **`useEffectEvent`** (stable in 19.2): CQ-1, CQ-9 and the 2 eslint-disables.
- **Not worth it:**
  - `useOptimistic`: sends outlive a transition, and the queue/failed states are a state machine.
  - `use()`: no suspense data.
  - ref-as-prop: already no `forwardRef` in the codebase.
- **Effort:** M
- **Plan overlap:** Phase 3 tab title, Phase 5 Start page rework. Adopt these while doing those.

### CQ-16 · Low (over-engineering, UX) · Wipe and Block are triple-confirmed
- **Where:** `ChatPage.tsx:201-230, 255-279`.
- **Evidence:** a modal confirm dialog, then a second "Tap again…" step inside it (`wipeStep`/`blockStep` state), plus an info toast saying "Tap again". That is 4 state variables and 2 toasts guarding 2 actions.
- **Change:** the dialog is the confirmation; delete `wipeStep`, `blockStep` and the toasts.
- **Effort:** S
- **Plan overlap:** **Phase 4** ("Wipe, Block and Leave dialogs", D11/D12). Decide there.

### CQ-17 · Low (bundle) · No lazy routes; socket.io is modulepreloaded on Start, Join and Privacy
- **Where:** `App.tsx:8-11`. All pages are static imports, and the built `index.html` modulepreloads `react`, `router`, `icons`, `crypto` and `socketio`.
- **Evidence:** socket.io-client (41 kB / 12.9 kB gz) and the chat UI are needed only on `/chat`. Crypto is needed at boot (`sweepEndedChats`, `createChat`), so it stays.
- **Change:** `const ChatPage = lazy(() => import("./pages/ChatPage"))` and the same for `PrivacyPage`, inside one `<Suspense fallback={<BootSpinner/>}>`. The gain is only on a first, uncached visit, because the service worker precaches everything. Do this after CQ-4/5/6, which are bigger wins.
- **Effort:** S
- **Plan overlap:** none.

### CQ-18 · Low (bug) · A reaction shows locally even when its send failed; duplicate reactions pile up
- **Where:** `useChatSession.ts:849-863` and `:276-289`.
- **Evidence:** `sendHidden` swallows a missing or failed ack and resolves anyway, and `sendReaction` then adds the emoji. `reactions.set(id, [...prev, emoji])` never deduplicates, so tapping 🔥 three times shows three chips.
- **Change:**
  - `sendHidden` returns the ack's ok, and the reaction is added only if it is true.
  - Store reactions as `Map<messageId, Map<senderId, emoji>>`: one per sender, and a new one replaces the old.
- **Effort:** S
- **Plan overlap:** none.

### CQ-19 · Low · Small platform replacements
- `Composer.tsx:78-80`: a UA sniff, evaluated on every render, decides `autoFocus`. Use `matchMedia("(pointer: coarse)")` once, or drop autofocus on touch.
- `ChatPage.tsx:182-191`: a `visualViewport` resize handler calls `scrollTo(0,0)` (keyboard cover). Adding `interactive-widget=resizes-content` to the viewport meta (`index.html:5`) handles Chromium natively; keep the handler only for iOS and comment why.
- `newSeatMaterial` base64url (`crypto/e2ee/index.ts:129`): fine. `Uint8Array.prototype.toBase64({alphabet:"base64url", omitPadding:true})` is native, but not at the safari17.5 floor, so leave it.
- **Effort:** S
- **Plan overlap:** Phase 5 "Reflow" for the viewport.

### CQ-20 · Note for the crypto/protocol auditor (uncertain)
`helloBundle(chatId)` is built once per connection effect (`useChatSession.ts:511`) and reused for every reconnect hello for the tab's whole life, which can be hours. SPK rotation happens only via `publishPrekeys`. I have not verified whether a stale hello bundle is ever served to the peer. If it is, build the bundle inside `hello()`.

---

## Bundle snapshot (scratch build of main, 6 Nov)

| Chunk | min | gz | Notes |
|---|---|---|---|
| index (app + brnr-e2ee + zod) | 243.7 kB | 72.5 kB | about 125 kB is library code (CQ-4); about 93 kB of that is zod (CQ-5) |
| react | 218.7 kB | 68.3 kB | react-dom 19 client, normal |
| crypto (@noble only) | 50.7 kB | 20.3 kB | |
| socketio | 41.2 kB | 12.9 kB | lazy-able (CQ-17) |
| router | 38.0 kB | 13.6 kB | |
| icons (lucide) | 11.0 kB | 4.3 kB | tree-shaking is fine: about 30 icons |
| CSS | 41.3 kB | 13.7 kB | |
| Precache | 1282 KiB / 39 entries | | could be about 700 KiB (CQ-6) |

Fonts: 21 files emitted (Plus Jakarta Sans 3 weights × 3 subsets × woff + woff2, and JetBrains Mono latin-500 × 2). Only the latin woff2 files are ever used by target browsers.

## Prioritised remediation (tech-debt score = (Impact + Risk) × (6 − Effort))

| Order | Item | Score | When |
|---|---|---|---|
| 1 | CQ-1 view-once bug | (4+5)×5 = 45 | now, a one-liner |
| 2 | CQ-4, CQ-6, CQ-7, CQ-8 build/PWA hygiene | (3+3)×5 = 30 | one PR before the next deploy |
| 3 | CQ-11 lint presets + CQ-10 + CQ-12 cleanups | (2+3)×4 = 20 | same PR, or a follow-up |
| 4 | CQ-2 session split (+ CQ-9, CQ-13 socket helper, CQ-18 fall out) | (5+4)×2 = 18 | before or with Phase 3 |
| 5 | CQ-3 memo + shared message Menu | (3+2)×3 = 15 | with Phase 5 |
| 6 | CQ-5 zod/mini in brnr-e2ee | (3+1)×3 = 12 | next lib release |
| 7 | CQ-14 typed socket event maps | (2+3)×3 = 15 | with CQ-2 |
| 8 | CQ-15, CQ-16, CQ-17, CQ-19 | low | alongside Phases 3–6 |

Net, ponytail-audit view: about −250 lines possible (the hook goes from 1053 to about 750 across 3–4 files with no refs or useCallbacks, plus CQ-7, CQ-12, CQ-16 and CQ-10), and 0 dependencies to remove. The fontsource packages that knip flags are false positives (imported from CSS). A build of main ships −73 kB min JS (zod/mini) and −580 KiB precache.
