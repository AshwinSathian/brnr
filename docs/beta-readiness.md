# BRNR Beta Readiness

## Scope
- Mobile app only (`brnr-mobile`)
- Goal: final pre-beta QA pass for UX edge cases, connection recovery, and release hygiene

## Device Matrix (minimum)
- Android small: Pixel 4a (or 360x780 class)
- Android large: Pixel 8 Pro (or 412x915+ class)
- iOS small: iPhone SE (3rd gen)
- iOS large: iPhone 15 Pro Max

## Manual QA Checklist

### Start Screen
- Launch app from cold start and verify buttons are visible without clipping.
- Enter invalid chat ID and verify inline validation hint appears.
- Paste a valid clipboard chat ID and verify Join enables.
- Verify `Join chat` and `Start new chat` flows still open chat exactly as before.
- On very small screens, verify content can scroll and no controls are cut off.

### Onboarding
- Verify rows render fully on small screens (no clipped body text).
- Verify `Continue`, `Skip`, and `Back` actions behave as before.
- Verify info-mode (`How it works`) returns to Start cleanly.

### Chat
- Join a room and verify status transitions: `Connecting -> Connected`.
- Send message, receive message, and long-press delete own message.
- Test long message and long URL/unbroken token; confirm bubble wraps without overflow.
- Trigger failed send (offline) and verify actionable toast copy is shown.
- Verify disconnect confirmation, then return to Start and rejoin by Chat ID.
- Trigger panic wipe confirmation and verify wipe path returns to Start.
- Verify Reduce Motion on/off still gates motion-heavy effects.

### Settings
- Verify theme toggle segment is readable on small and large devices.
- Verify Haptics and Sounds toggles align and text does not clip.
- Verify notification permission request button states (`idle`, `loading`).
- Verify `Reset onboarding` returns user to onboarding flow.

## Network Scenarios
- Offline at app launch: verify init error copy is actionable and `Retry` is visible.
- Slow/flaky network during join: verify connecting state is visible and user can retry/disconnect.
- Mid-chat disconnect: verify offline banner is visible and retry affordance appears.
- Recover network and retry: verify reconnect succeeds without app restart.

## Release Checklist

### Config + Environment
- Confirm `brnr-mobile/app.config.ts` and runtime env values target beta backend.
- Confirm API/WS base URLs are correct and use expected protocol for beta.
- Confirm push notification permissions/entitlements are configured for build profile.

### Build
- Install deps: `npm install`
- Lint mobile: `npm -w brnr-mobile run lint`
- Typecheck mobile: `npm -w brnr-mobile run typecheck`
- Build contracts (workspace): `npm run build:contracts`
- Create beta build with EAS (if using EAS):
  - Android: `cd brnr-mobile && npx eas build --platform android --profile preview`
  - iOS: `cd brnr-mobile && npx eas build --platform ios --profile preview`

### Versioning
- Bump `brnr-mobile/package.json` version for each beta candidate.
- Keep iOS build number / Android version code monotonically increasing in app config.

### Smoke Test (post-build)
- Fresh install on one Android + one iOS device.
- Complete onboarding once and verify it stays hidden on next launch.
- Verify start/join/create, send/delete, panic wipe, and settings toggles.
- Verify reconnect behavior after forcing offline/online transition.

## Known Limitations / Tradeoffs
- Chat content is intentionally ephemeral and can disappear after wipe/expiry.
- Message plaintext is in-memory only on device; app restarts may lose unsynced local context.
- If backend is unavailable, chat creation/join is blocked until retry succeeds.
