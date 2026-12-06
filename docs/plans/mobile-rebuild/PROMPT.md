Rebuild BRNR's mobile app from the ground up, for iOS and Android, so it speaks today's protocol
and backend and is better than the old app in every respect: performance, security, privacy,
engineering, design and accessibility. Everything about the app is open to change: the stack, the
packages, the structure, and the decision to use React Native at all. The protocol, the backend's
storage rules and the product's promises are not. Where those block a better app, stop and ask me.

This prompt has two parts. Part 1 is research and a plan, which ends with my approval. Part 2 is
the build, which starts only after I approve the plan. Don't write app code in Part 1.

## Where things stand (2026-12-06)

- `brnr-mobile/` is dead code. It is Expo SDK 54, React Native 0.81.5, expo-router 6,
  socket.io-client, AsyncStorage, Storybook, i18next and Plus Jakarta Sans, on `brnr-e2ee` 1.1.0
  (protocol 2): about 15.7k lines of TypeScript in 105 files. It talks to a backend that no longer
  exists, it doesn't compile, and it's outside `verify`, `check:all` and CI. Read it for ideas
  worth keeping, such as `modules/backup-exclusion`, screen-capture protection and the App Store
  docs. Assume none of it survives.
- The backend is `brnr-worker`: one Cloudflare Worker and one Durable Object per chat. The REST
  routes are `POST /v1/chats` (create, which needs a Turnstile token and its `turnstileWidget`),
  `/v1/chats/availability`, `/v1/chats/block` and `/v1/chats/reports`. Each chat's socket is
  `/v1/rooms/<roomRef>/ws`, where `roomRef = base64url(SHA-256("brnr-room|" + code))`, with the
  subprotocols `brnr.v1` and `brnr.seat.<secret>`. Frames and events are in
  `brnr-contracts/src/ws`. The caller-side E2EE flows are in `brnr-contracts/src/e2ee`. The
  protocol is 3, from `brnr-e2ee` 2.0.0, pinned exactly. Chat codes never go in a URL.
- The web app (`brnr-web`) is the reference client. It is hardened, adversarially reviewed and
  well tested: 524 unit tests, 135 mocked e2e tests and 88 real-stack tests. Its session logic is
  `brnr-web/src/chat/session.ts`, `state.ts` and `socket.ts`, and its crypto adapter and storage
  are in `brnr-web/src/crypto/e2ee`. Every feature and every hard-won fix in there is a
  requirement for the app. That covers:
  - burn timers and the burn animation, view once with the flag inside the plaintext, reactions,
    encrypted nicknames
  - safety numbers with QR scan, report, block, wipe, leave, quick exit, discreet mode, read
    receipts, typing and presence
  - sync merge keyed by sender and id, the offline queue, reconnects with seat proof, and the pong
    check
- Read these before you decide anything:
  - README.md, SECURITY.md (keys and storage, trust model, accepted limits), MAINTENANCE.md,
    DEVELOPMENT.md, CONTRIBUTING.md
  - docs/design-system.md and docs/voice.md, the "Ash & Ember" tokens in `brnr-web/src/index.css`,
    and the type: Bricolage Grotesque, Figtree and JetBrains Mono
  - docs/e2ee-hermes-timing.md, docs/export-compliance.md, the App Store docs in docs/
  - docs/reviews/adversarial-2026-12/FINDINGS.md
  - the strategy report `reports/BRNR future strategic outlook.md`, which is untracked. If it's
    missing, ask me for it.
- BRNR is AGPL-3.0-only and its repository is public. GitHub Actions is manual-only (owner
  decision L7). Every check runs locally through `npm run check:all` and the pre-push hook.

## Part 1: research and plan

1. Check the current state of every candidate technology in Context7 or the official docs before
   you state anything about it. Note the version and date you checked in the plan. Your training
   data is out of date. At minimum, check:
   - Expo's latest SDK, React Native's New Architecture and Hermes (including Static Hermes)
   - expo-router or its alternatives
   - secure storage: Keychain/Keystore wrappers, and SQLite with encryption (op-sqlite or
     expo-sqlite with SQLCipher)
   - `crypto.getRandomValues` and fast hashing or AEAD on Hermes (react-native-quick-crypto or
     similar)
   - Universal Links and App Links
   - WebSocket subprotocol support in React Native on both platforms
   - Turnstile on mobile, and App Attest / Play Integrity
   - Maestro and Detox
   - Swift/SwiftUI, Kotlin/Compose and Kotlin Multiplatform, for comparison
2. Decide the stack on evidence, and write the decision up with the options you rejected. One
   constraint should weigh heavily. `brnr-e2ee` is TypeScript, and the web client's session layer
   is the tested, reviewed implementation. A fully native app needs a second crypto and session
   implementation, which doubles what an audit has to cover and what can drift. If you recommend
   native anyway, show why the gain is worth that. Consider moving the platform-neutral parts of
   `brnr-web`'s session layer into a shared workspace package, used by both web and mobile behind
   small storage, socket and clock interfaces. Web must stay green throughout, with its existing
   tests moving along with the code.
3. Measure before you design around performance. On Hermes, on a mid-range Android phone and an
   older iPhone (ask me which devices I have), time:
   - `brnr-e2ee`'s worst cases: the ML-KEM-1024 handshake, and a decrypt that skips 2,000 messages
     and ratchets
   - cold start
   - scrolling a 500-message chat

   Set budgets from what you measure: cold start, time to first message, frame drops, binary
   size. Make them checks.
4. Settle the backend changes the app needs, and treat each one as a backend plan change under
   its storage rule: anything written to a Durable Object persists for 30 days in effect. Known
   ones:
   - **WebSocket upgrades:** they need an `Origin` in `ALLOWED_ORIGINS`
     (`brnr-worker/src/index.ts`, `socket()`). Decide how native clients pass without weakening
     the browser check.
   - **Turnstile on create:** decide how the app proves a person is creating a chat, for example
     Turnstile in a WebView or App Attest / Play Integrity verified by the Worker, so the daily
     cap stays protected.
   - **Invite links:** links are `https://chat.brnr.ashwinsathian.com/c#<code>.<ttl>.<commitment>.<psk>`.
     Universal Links and App Links need `apple-app-site-association` and `assetlinks.json` served
     by `brnr-web`, with the right headers, and covered by `scripts/web-live.mjs`. The fragment
     must reach the app intact and never be sent anywhere.
   - **Push:** the backend has none, and the privacy promise rules out most designs. Recommend
     whether v1 ships without push, and how a later version could add it without the server
     learning more.
5. Treat the native app as BRNR's answer to its biggest trust gap. A web app's code comes from
   the server on every visit, and a signed store build doesn't. Keep it that way:
   - no over-the-air JavaScript updates (no `expo-updates`), unless they're code-signed and you
     can show they don't reopen the gap
   - reproducible or at least verifiable builds, with published hashes
   - the Settings "Source code" link to the exact commit, as on web (AGPL §13)
   - no analytics, crash reporting or ads SDK of any kind
   - native privacy defaults:
     - secure flag and screenshot handling
     - app-switcher blur
     - Keychain items with `ThisDeviceOnly`, excluded from backups
     - incognito keyboard hints where the platform has them
     - no clipboard history for copied secrets
   - permissions: camera for QR scanning only, asked at the moment of use
6. Write the plan as `docs/plans/mobile-rebuild/PLAN.md` plus `checks.json`, in the shape of the
   other plans in `docs/plans/`. It needs:
   - decisions with reasons and rejected options
   - a parity table against the web, feature by feature
   - the backend changes
   - vertical slices that each end in something I can run on a phone
   - the checks for each slice, written before its code
   - budgets
   - owner steps: Apple and Google accounts, signing, store listings, the 17+ rating decided
     earlier, export compliance
   - risks
   - what's out of scope

   Run fresh-context adversarial reviews of the plan (security, protocol, UX), and iterate until
   none has a Blocker, High or Medium left. Then stop and ask me to approve it.

## Part 2: build (only after I approve the plan)

- Branch per slice from main, never commit to main, and merge after the slice's checks pass. Let
  the pre-push hook run `check:all`. Chain git steps with `&&`, never `;`.
- Add the app to `check:all` in the first slice that compiles: typecheck, lint, unit tests, and
  an end-to-end suite (Maestro or Detox) against the local stack from `scripts/e2e-stack.sh`. The
  app must stay in the gate from then on.
- Delete, don't deprecate. The new app replaces `brnr-mobile/` in one cutover. Remove the old
  app's code, its Dependabot PRs and its stale docs, and make sure `scripts/e2ee-1x-guard.sh`
  passes with no exceptions for mobile.
- Protocol and crypto changes go into `brnr-e2ee` in its own repository and release, never
  forked or patched here. Web and mobile always ship on the same protocol.
- Backend changes go out in this order: `brnr-worker`, then `brnr-web`, then the app. Never run
  `wrangler rollback` on brnr-web without a version id.
- Every user-facing claim stays true. Update the site, README, SECURITY.md and the privacy policy
  in the same slice that changes behaviour. Keep `scripts/claims.test.mjs` green, and extend it to
  the app's copy. The site says "nothing to install", so revisit it once the app ships.
- Accessibility to the same bar as web: VoiceOver and TalkBack, Dynamic Type and font scaling,
  reduced motion, contrast, 44 pt targets.
- After each slice, run a fresh-context review, plus the owasp-security skill for anything
  touching keys, storage, links or the network. Fix Important findings, or log why one doesn't
  apply.
- Production rules:
  - Don't create chats on production. The global cap is 40 a day.
  - I do the device tests against production by hand.
  - Never print, paste or write a secret to disk; pipe it in.
  - Don't submit to a store; that's an owner step.

Report at the end of each slice: what changed, what was verified and how, what wasn't, and what
you need from me.
