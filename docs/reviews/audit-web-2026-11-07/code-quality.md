# BRNR web: architecture, React quality, bundle and over-engineering re-audit

Auditor dimension: architecture / React / bundle / over-engineering. Repo read-only. Main @ e14a4c3.
Skills applied: vercel-react-best-practices (rerender-*, bundle-*, rendering-*), vite (Vite 8 / Rolldown), ponytail-audit, engineering:tech-debt.
Previous audit: `docs/reviews/audit-web-2026-11-06/code-quality.md` (CQ-1…CQ-20). The remediation plan shipped since (`phase-log.md`).

Evidence gathered:
- Scratch builds, all outside the repo (`dist/` untouched):
  - `npx vite build --outDir …/scratchpad/audit-z/build` (the metrics below)
  - the same with `--sourcemap` (`build-sm`), mapped back to source modules with `source-map-js` to get bytes per module
  - one experiment build (`build-se`) through a scratch config that marks `@brnr/contracts` and `class-validator` side-effect free (ZCQ-3)
- `npm -w brnr-web run lint` and `npm -w brnr-web run typecheck` are both clean (`--max-warnings 0`). `npm -w brnr-web test`: 423 tests pass; `src/chat` line coverage is 96.9%.
- `npx knip`.
- A micro-benchmark of `toLocaleTimeString` against a hoisted `Intl.DateTimeFormat` (Node, this machine).

The architecture debt from 11-06 is paid down: the session is a plain class behind `useSyncExternalStore` with a pure, tested reducer; bubbles are memoised with stable id-keyed callbacks; there is one shared Menu and one IntersectionObserver; the socket is typed end to end; lint is strict and clean. What remains is mostly **bytes on the first visit** and **one render hot path**. No High findings.

## Metrics

| Metric | 2026-11-06 (main @ a8a66e8) | Now (e14a4c3) | Note |
|---|---|---|---|
| Main chunk `index-*.js` | 243.7 kB / 72.5 kB gz | **157.8 kB / 48.1 kB gz** | brnr-e2ee and zod moved to `crypto` (CQ-4). App code itself grew by about 44 kB since the remediation (114 kB right after it), from phases 3–8. |
| `crypto` chunk | 50.7 kB / 20.3 kB gz | 180.4 kB / 58.7 kB gz | zod 85.1 kB, brnr-e2ee 40.1 kB, `@noble` 49.7 kB |
| `react` / `router` / `socketio` / `icons` | 218.7 / 38.0 / 41.2 / 11.0 kB | 218.7 / 38.0 / 41.2 / 14.5 kB | |
| Total JS | about 603 kB / 192 kB gz (the 6 chunks listed then) | **658.0 kB / 210.1 kB gz** (9 files) | includes the lazy `workbox-window` (5.7 kB) and `pwa-register` (1.1 kB) |
| JS modulepreloaded on every route | everything | everything except the two PWA files | see ZCQ-1 |
| CSS | 41.3 kB / 13.7 kB gz | 33.9 kB / 7.0 kB gz | |
| Precache | 1282 KiB / 39 entries | **738.6 KiB / 18 entries** | latin woff2 only; icons excluded (CQ-6) |
| ESLint (strict presets) | 26 issues (strict config, not enabled) | 0, enforced | CQ-11 |

## Findings

Severity: **High** = user-visible bug, or something that blocks work. **Med** = real cost (perf, bytes, maintenance). **Low** = cleanup.

---

### ZCQ-1 · Med (bundle) · Start and Join load the whole app: the chat route isn't lazy, and the 180 kB crypto chunk is on the boot path
- **Where:**
  - `src/App.tsx:6-10`: all pages are static imports, and `sweepEndedChats` is a static import.
  - `src/crypto/e2ee/index.ts:80`: `const e2ee = createE2ee()` runs at module top, in the same module as the seat database helpers.
  - `src/api/chats.ts:12`: `newSeatMaterial` is a static import.
- **Evidence:**
  - The built `index.html` modulepreloads `react`, `router`, `icons`, `crypto` and `socketio` on every route. A cold visitor who opens an invite link (`/c`, the funnel's first page) downloads and parses **658 kB of JS (210 kB gz)** before anything can happen.
  - From the sourcemap, these modules are only used on `/chat`:
    - `chat/session.ts` (24.3 kB) and `chat/state.ts` (5.3 kB)
    - `ChatPage` (12.7 kB), `MessageList` (7.6), `ChatHeader` (5.1) and `MessageBubble` (4.6)
    - `qr.ts` (4.1 kB) and `SafetyNumberDialog` (3.3 kB)
    - `Menu`, `Composer`, `ReportModal`, `CodeCard`, `ChatRefusal`, `Toast` and `useConnectivity`
    - socket.io-client (41.2 kB)

    That is **about 125 kB min, roughly 40 kB gz**.
  - The `crypto` chunk (180 kB) is needed at boot only because `App` imports `sweepEndedChats` from the module that also builds the E2EE context. The sweep, `getSeat` and `listSeats` are plain IndexedDB calls. Start and Join need the library only when **Start a chat** or **Join this chat** is tapped (`newSeatMaterial`).
  - The service worker precaches everything after the first load, so this costs only the **first visit**. That is exactly the invite-link visit, on a phone.
- **Fix:**
  1. `const ChatPage = lazy(() => import("./pages/ChatPage"))` (and `PrivacyPage`), with one `<Suspense fallback={null}>` around `<Routes>`.
  2. Split `crypto/e2ee/seats.ts` out of `index.ts`: the seat DB, `getSeat`, `listSeats`, `forgetChat`, `sweepEndedChats` and `deleteDb`, all IndexedDB only. `closeCtx` becomes a callback that the adapter registers.
  3. `newSeatMaterial` and `ensureSeat` load the adapter with `await import("../crypto/e2ee")` on the tap. Warm it with `requestIdleCallback(() => import(...))` on Start and Join, so the tap doesn't wait.

  Expected first-load JS on Start and Join: about 350 kB min instead of 658 kB, under half the parse.
- **Effort:** M
- **Status vs 11-06:** CQ-17, reopened and larger. Then it was "socket.io only, do it after CQ-4/5/6"; now that those are done, this is the biggest remaining byte win.

### ZCQ-2 · Med (perf) · The message log recomputes every row, with a fresh `toLocaleTimeString`, on every ChatRoom render; ChatRoom renders on typing, presence, toasts, scroll and 1 Hz while offline
- **Where:**
  - `src/components/chat/MessageList.tsx`:
    - `:101` defines `clock`, which uses `toLocaleTimeString`
    - `:293-330` calls `burnProps(...)` for every row on every render, plus once more for the end of each run
    - `:190` rebuilds the `anchored` Set on every render
    - `MessageList` itself is not memoised
  - `src/pages/ChatPage.tsx`:
    - `:427-429`: `joinedRow` is new JSX on every render, with an inline `onCompare`
    - `:405`: `useConnectivity` lives in ChatRoom, and its countdown `setNext` ticks once a second while the socket is down (`hooks/useConnectivity.ts:100-107`)
- **Evidence:**
  - The bubbles' memo holds (CQ-3 is done, and the e2e render count proves it). The **list around them doesn't**: every ChatRoom state change re-runs the whole `rows.map`, and `burnProps` formats a clock time for every delivered message.
  - Measured on this machine (Node 25): `toLocaleTimeString` costs **25.5 µs per call**; a hoisted `Intl.DateTimeFormat#format` costs **0.4 µs**. At 200 messages that is about 5–6 ms per render on a laptop, and several times that on a mid-range phone.
  - Renders come from:
    - peer TypingStart / TypingStop
    - Presence
    - every toast
    - each near-bottom scroll flip
    - the minute tick
    - **once a second for the whole time the connectivity banner counts down**, because `secondsToNextCheck` is ChatRoom state
  - The same uncached formatter is copied in 4 places:
    - `MessageList.tsx:101`
    - `MessageBubble.tsx:48`
    - `lib/ttlCopy.ts:29`
    - `ReportModal.tsx:36` (`toLocaleString`)
- **Fix:**
  1. Add one `lib/time.ts` with `const HM = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit" })` and use it in all four places.
  2. Fold `burnProps` and `groupBurnsAt` into the `rows` `useMemo`, keyed on `[messages, selfId, skew, serverNow, sessionChat]`.
  3. `export const MessageList = memo(...)`, and `useMemo` the `joinedRow` element on `[state.joined, chatId]`.
  4. Move the 1 Hz countdown into `ConnectivityBanner`: `useConnectivity` returns `state`/`checking`/`checkNow`, and the banner owns `secondsToNextCheck`.
  5. Optional, after the above: put `isPeerTyping` in a `useSyncExternalStore` selector, so typing re-renders only the `typing-status` line.
- **Effort:** S
- **Status vs 11-06:** the remainder of CQ-3, at list level.

### ZCQ-3 · Med (bundle) · `class-validator` and every REST DTO ship to the browser: about 17 kB of server validation code in the main chunk
- **Where:**
  - `brnr-contracts/src/index.ts` re-exports `rest/*.dto.ts`.
  - Those files define decorated DTO classes (`@IsString`, `@IsUUID`, `@Matches`…) **and** values the web uses:
    - `DevicePlatform` (`rest/devices.dto.ts:9`), used at `api/client.ts:2`
    - `REPORT_CATEGORIES` and `REPORT_MAX_MESSAGES` (`rest/reports.dto.ts:19,29`), used in `ReportModal` and `session.ts`
  - `brnr-contracts/package.json` has no `sideEffects` field.
- **Evidence:**
  - The sourcemap of the main chunk includes `class-validator/esm5/*` (MetadataStorage, ValidationTypes, register-decorator, IsString, IsUUID, MaxLength, Matches, IsEnum, IsInt, Min, IsIn, IsOptional, ValidateBy) at **9.6 kB**, `validator/lib/*` at **2.5 kB**, and all 5 `rest/*.dto.js` at **4.6 kB**.
  - That includes `auth.dto` and `block.dto`, from which the web imports **only types**. Decorator calls are side effects, so the bundler can't drop them.
  - Experiment: marking contracts and class-validator side-effect free in a scratch config saves only 2.5 kB (157.8 → 155.3 kB). The modules whose values the web does use still run their decorators.
- **Fix:**
  - Move `DevicePlatform`, `REPORT_CATEGORIES`, `REPORT_MAX_MESSAGES`, `REPORT_NOTE_MAX_LEN` and the `*_ROUTES` constants into decorator-free files (`limits.ts`, or `rest/constants.ts`). The DTO files then import them.
  - Add `"sideEffects": false` to `brnr-contracts/package.json`.
  - Optionally, put the DTO classes behind a `@brnr/contracts/dto` subpath that only the API imports. The package's own description says "TypeScript-only contracts".
  - Re-check with a sourcemap build that `class-validator` is gone from `index-*.js`.
- **Effort:** S (contracts and api only; no behaviour change)
- **Status vs 11-06:** new. It was missed in 11-06, when the zod bytes hid it.

### ZCQ-4 · Med (bundle) · Full zod v4 is still 85 kB of the crypto chunk
- **Where:** `node_modules/brnr-e2ee` 1.1.0 (`dist/chunk-*.js`: `import { z } from "zod"`). It is a nested copy, `brnr-e2ee/node_modules/zod` 4.6.6.
- **Evidence:** in the sourcemap, `zod` is **85.1 kB of the 180.4 kB** `crypto` chunk: more than brnr-e2ee (40.1 kB) and all of `@noble` together. 11-06 measured `zod/mini` for the same schema shapes at about 20 kB min / 6.4 kB gz.
- **Fix:** unchanged from CQ-5. Switch to `zod/mini` in the brnr-e2ee repo, release 1.1.1, then bump it here and in contracts. With ZCQ-1 this chunk leaves the boot path anyway; this fix shrinks the first chat open.
- **Effort:** M (library repo, its own session)
- **Status vs 11-06:** CQ-5, still open.

### ZCQ-5 · Low (duplication) · Small helpers re-implemented a few files over
Each item, with the risk it carries and the fix:

| What | Where | Risk | Fix |
|---|---|---|---|
| `"brnr.chat"` literal | `lib/quickExit.ts:42`; `lib/openChat.ts` has it as `CHAT_KEY` | Renaming the key silently breaks quick exit's forget, a privacy path. | Export `forgetCurrentChat()` from `openChat.ts` and call it. |
| Coarse-pointer check | `components/chat/Composer.tsx:21` (`const coarse = …`); `lib/pointer.ts` already exports `coarsePointer()` | | Use `coarsePointer()`. |
| "Focus the composer" selector, 4× | `ChatPage.tsx:231, 310, 570`; `MessageBubble.tsx:47` | ChatPage defines `composerFocus` at :310 and doesn't use it at :231 or :570. | One `focusComposer()` in `lib/pointer.ts`, taking the coarse guard. |
| base64url encode, 2× | `crypto/e2ee/index.ts:152` (inline in `newSeatMaterial`) and `:551` (`b64u`) | | Use `b64u` in both. |
| IndexedDB "transaction committed" promise, 3× | `store.ts:32` (`done`), `crypto/e2ee/index.ts:105, 118` (inline in `seatTx` and `updateSeat`) | | Export `done` and reuse it. |
| `"brnr-sn:"` prefix | `SafetyNumberDialog.tsx:181`; `QR_PREFIX` in `crypto/e2ee/index.ts` | | Export the constant. |
| Time formatter, 4× | see ZCQ-2 | | |

- **Effort:** S. About −25 lines.

### ZCQ-6 · Low (delete) · Unused exports, a stale comment, and a knip that can't gate CI
- **knip, real hits:**
  - Exported but used only in their own file: `REACTION_EMOJIS` and `buildRows` (`MessageList.tsx:8, 24`), `joinedText` (`JoinedRow.tsx:8`), `probeConnectivity` (`useConnectivity.ts:21`) and `type Peer` (`chat/state.ts:16`). Un-export them.
  - `JoinedRow.tsx:7` says `joinedText` is "shared by the row and the status announcement". It isn't any more; fix the comment.
  - e2e helpers `CODE_IN_URL`, `resetPrefs` and `setPref` (`tests/e2e/helpers.ts:23, 131, 136`) have no users. Delete them.
- **knip, false positives:**
  - the `@fontsource/*` packages (imported from CSS)
  - `serve` (used by `ecosystem.config.cjs`)
  - `public/sw-notify.js` (loaded by Workbox `importScripts`)
  - `ecosystem.config.cjs` itself

  Add a `knip.json` with `ignoreDependencies`/`ignore` for these, so `npx knip` exits 0. It can then join `turbo run lint`.
- **Production test hook:** `resetForTests` (`crypto/e2ee/index.ts:252`) still ships, a CQ-12 leftover. Move it to a test helper that imports the module's internals, or accept it and say so.
- **Stale comments:**
  - `vite.config.ts:20` still says "(JS, CSS, fonts, icons)"; icons are excluded two lines below.
  - `App.tsx:69-78` stacks two doc comments: the RouteFocus one sits above `LaunchLinks`. Move it down to `RouteFocus`.
- **Effort:** S. About −20 lines.

### ZCQ-7 · Low (yagni / shrink) · State synced during render where mounting on open is simpler; props that duplicate a hook
- **Where:**
  - "adjust state while rendering" blocks (`if (x !== prev) { setPrev(x); … }`), 8 of them:
    - `ReportModal.tsx:61-71`
    - `SettingsDrawer.tsx:58-62`
    - `Composer.tsx:40-45`
    - `ChatPage.tsx:41-48, 106-107, 200-204`
    - `MessageList.tsx:204-205`
    - `useConnectivity.ts:81-90`
  - Redundant props: `SettingsDrawer.tsx:14-17`.
  - Wrapper callbacks: `hooks/usePreferences.ts:20-30`.
- **Evidence:**
  - These blocks replaced the 11-06 `set-state-in-effect` effects (CQ-10), and lint is clean. But two of them only exist to reset a form each time a dialog opens:
    - `ReportModal` resets 5 fields plus a snapshot.
    - `SettingsDrawer` resets the nickname draft.
  - Rendering the dialog body only while open does the same with no code: `{open && <ReportForm …/>}`, where state initialises fresh and the snapshot is `useState(() => getReportableMessages())`. `Dialog` already renders its sheet only when open.
  - `SettingsDrawer` takes `themeMode`, `showReadReceipts`, `onThemeChange` and `onReadReceiptsChange` as props, and *also* calls `usePreferences()` for `discreet`. Both callers pass the same store values. It should read them all from the hook: 4 props × 2 call sites removed.
  - `usePreferences` wraps three one-line setters in `useCallback` around a module-level store, so they are stable anyway. Export `setTheme`, `setShowReadReceipts` and `setDiscreet` from `state/preferences.ts`.
- **Fix:** as above. Keep the render-time pattern where it really derives state: Composer, `useConnectivity`, the scroll tracking.
- **Effort:** S. About −40 lines.

### ZCQ-8 · Low (maintenance) · `ChatSession.reset()` re-lists about 25 fields by hand
- **Where:** `src/chat/session.ts:301-328`, against the field initialisers at `:156-213`.
- **Evidence:**
  - Every per-run field is declared once with its initial value and re-assigned again in `reset()`. A field added later and missed in `reset()` survives a `start()`: a Take over (`steal`), or a StrictMode remount.
  - Nothing catches that. Today the lists match: `skew`, `decryptChain` and `maintainChain` are intentionally not reset.
  - session.ts is 1343 lines: 1741 with `state.ts` and the hook, against about 1050 before the split. The growth is real features (held deletes, reveal, recovery controls, leave), and coverage is high. The two-list pattern is the fragile part.
- **Fix:** group the per-run fields into one object: `type Run = { ready: boolean; seat: SeatRecord | null; plaintext: Map<…>; … }`, with `const newRun = (): Run => ({ … })`. Then `reset()` is `this.run = newRun()`, and timers are cleared from `this.run` in one loop.

  Ponytail: do it the next time a field is added, not as its own PR.
- **Effort:** M (mechanical; the existing session tests cover it)

### ZCQ-9 · Low (hygiene) · A promise with no rejection handler and timers left running on unmount
- `pages/JoinPage.tsx:36`: `void getSeat(code).then(...)` has no rejection handler. Where IndexedDB is blocked, the invite page logs an unhandled rejection. Add `, () => undefined` (StartPage's `listSeats` already does).
- `ChatPage.tsx:333`: the `handleDelete` focus `setTimeout`, and `ChatPage.tsx:63`: `useConnectionNote`'s `requestAnimationFrame`. Neither is cleared on unmount, so both can run against a gone page (harmless, but noisy under StrictMode). Return or track the ids.
- `MessageList.tsx:234-240`: the `pointerup`/`pointercancel` listeners added by `onOpenActions` aren't removed if the list unmounts mid-press.
- **Effort:** S

---

## Status of 2026-11-06 findings

| ID | Status |
|---|---|
| CQ-1 view-once timer restart | **Fixed.** The 2 s timer lives in `ChatSession.revealViewOnce`; no render restarts it. |
| CQ-2 1053-line hook | **Fixed.** `chat/state.ts` (pure reducer, tested), `chat/session.ts` (class), 25-line hook. Its growth is noted in ZCQ-8. |
| CQ-3 log re-renders | **Mostly fixed.** Memoised bubbles, stable callbacks, one Menu, one observer. The list-level recompute remains: ZCQ-2. |
| CQ-4 stale crypto chunk regex | **Fixed** (`brnr-e2ee\|@noble\|zod`). |
| CQ-5 full zod | **Open.** ZCQ-4. |
| CQ-6 precache 1282 KiB | **Fixed.** 738.6 KiB / 18 entries. |
| CQ-7 no-op runtimeCaching | **Fixed** (deleted). |
| CQ-8 update banner race | **Fixed.** One `lib/swUpdate.ts`, `updateSW(true)` plus a `controllerchange` fallback. |
| CQ-9 errors as state | **Fixed.** `onNotice` events; `peerJoinedAt` and `lastErrorCode` gone. |
| CQ-10 set-state-in-effect | **Fixed** (lint enforces it). Some of the replacements are heavier than needed: ZCQ-7. |
| CQ-11 lint presets | **Fixed.** `recommendedTypeChecked` plus `react-hooks` recommended, `--max-warnings 0`, 0 issues. |
| CQ-12 dead code | **Fixed,** except `resetForTests` and new unused exports: ZCQ-6. |
| CQ-13 duplication | **Fixed** (`req` shared, `later()`, `withTimeout`, one safety dialog, `ttlCopy`). New small copies: ZCQ-5. |
| CQ-14 untyped socket | **Fixed.** `Socket<ServerToClientEvents, ClientToServerEvents>`. 5 `!` assertions remain in `session.ts` (442, 612-616, 658-659); acceptable. |
| CQ-15 React 19 primitives | **Partly.** `<title>` hoisting and `useEffectEvent` adopted. `useActionState` not adopted (Start, Report); fine as is. |
| CQ-16 triple confirm | **Fixed.** One dialog state, one confirm. |
| CQ-17 no lazy routes | **Open,** and now the largest byte win: ZCQ-1. |
| CQ-18 reaction send/dedupe | **Fixed.** One per sender, rolled back on failure. |
| CQ-19 platform replacements | **Fixed** (`interactive-widget`, `--vvh`, no UA sniff). One duplicate coarse check: ZCQ-5. |
| CQ-20 stale hello bundle | **Fixed.** Built per connect. |

## Prioritised remediation (tech-debt score = (Impact + Risk) × (6 − Effort))

| Order | Item | Score | When |
|---|---|---|---|
| 1 | ZCQ-2 log hot path (`Intl` formatter, memo rows, countdown into the banner) | (3+2)×5 = 25 | next web PR |
| 2 | ZCQ-3 class-validator out of the browser | (3+1)×5 = 20 | with any contracts change |
| 3 | ZCQ-1 lazy `/chat`, plus seats split from the E2EE adapter | (4+2)×3 = 18 | before the next growth push; it is the first-visit cost |
| 4 | ZCQ-5, ZCQ-6, ZCQ-9 cleanups (plus `knip.json` in CI) | (1+2)×5 = 15 | one small PR |
| 5 | ZCQ-7 mount-on-open, prefs setters | (1+1)×5 = 10 | with the next Settings or Report touch |
| 6 | ZCQ-4 zod/mini in brnr-e2ee | (3+1)×3 = 12 | next library release |
| 7 | ZCQ-8 per-run state object | (1+2)×3 = 9 | next time a session field is added |

Ponytail-audit view: about −85 lines possible (ZCQ-5, ZCQ-6, ZCQ-7) and 0 dependencies removed from web. ZCQ-3 removes `class-validator` and `validator` from the browser bundle, but not from the repo. Byte wins on first load:
- about −125 kB of JS on Start and Join from the lazy chat route, and −180 kB more by taking crypto off the boot path (ZCQ-1)
- −17 kB from the main chunk (ZCQ-3)
- −65 kB from the crypto chunk (ZCQ-4)
