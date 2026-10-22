# BRNR Mobile

Expo-managed React Native app for BRNR. iOS and Android.

## What this app does

- **Create or join a burner chat** by entering a 12-character chat code — random or user-chosen
- **Real-time encrypted messaging** over Socket.IO
- **End-to-end encryption** via an X3DH handshake feeding a Double Ratchet (`@brnr/e2ee`, vendored and signature-checked) — the server cannot read your messages
- **Ephemeral by design** — messages expire after 24 hours; panic-wipe clears everything instantly for both participants
- **Screen capture protection** — while a chat is open, the app requests the OS to block screenshots and recording
- **Cinder theme** — warm charcoal background (#0D0B0A), ember orange accents (#FF5C3A), Plus Jakarta Sans typeface

Privacy guardrails:

- No message-body persistence. Decrypted text lives in memory only.
- No plaintext, ciphertext, or token logging.
- No user accounts, email, or phone numbers.

---

## Prerequisites

- **Node.js** 24.19.0 (see the root `.nvmrc`)
- **npm** (workspace-aware)
- **Expo Go** on a physical device, and/or iOS Simulator / Android Emulator
- A running BRNR API instance (see [brnr-api/README.md](../brnr-api/README.md))

---

## Install

From the repo root:

```bash
npm install
```

---

## Run

```bash
npm -w brnr-mobile start
```

Then:

- Press `i` to open in iOS Simulator
- Press `a` to open in Android Emulator
- Scan the QR code with Expo Go on a physical device

---

## API configuration

The API and WebSocket base URL defaults are set in `src/config.ts`:

```
API: https://brnr-api.ashwinsathian.com
WS:  https://brnr-api.ashwinsathian.com
```

For **local development**, override these to point at your local API:

```ts
// src/config.ts
export const CONFIG = {
  API_BASE_URL: "http://localhost:3000",
  WS_BASE_URL:  "http://localhost:3000",
};
```

> **Physical devices:** `localhost` will not resolve. Use your machine's LAN IP (`http://192.168.x.x:3000`) or the Cloudflare tunnel URL.

You can also override via environment variables at build time using `app.config.ts`:

```bash
API_BASE_URL=https://your-api.example.com npx expo start
```

---

## Features

### Chat ID flows

| Flow | How |
|---|---|
| **Random ID** | Tap "New Chat" — a cryptographically random 12-char code is generated and you enter the room immediately |
| **Custom ID** | Type your own 12-character code (`[a-z0-9]`) in the code input — the app checks live room availability and labels the button "Start Chat" (room free) or "Join Chat" (someone waiting) |
| **Join by code** | Same input — enter a code someone shared with you |

The code input performs a debounced availability check (400 ms) against the server. Results:

| Status | Meaning | Button label |
|---|---|---|
| Available | Room is empty | Start Chat |
| Someone's waiting | One participant connected | Join Chat |
| Chat is full | Two participants — at capacity | Chat Full (disabled) |
| Couldn't check | Network error | Try Anyway |

### End-to-end encryption

Once both participants connect and exchange signed prekey bundles, an X3DH-style handshake bootstraps a Double Ratchet session (`@brnr/e2ee`) and all subsequent messages are encrypted client-side. The server stores ciphertext only. Encryption status is visible in the chat header. See the root [README's Protocol section](../README.md#protocol) and [SECURITY.md](../SECURITY.md) for details.

### Panic wipe

Either participant can panic-wipe the room at any time. This instantly deletes all messages on the server, clears local E2EE session state, and disconnects both clients. There is no undo — this is deliberate: a user under duress can wipe instantly with zero extra taps.

---

## UI conventions

### Copy and accessibility strings

All user-facing strings live in exactly two places:

- `src/styles/microcopy.ts` — visible UI text
- `src/styles/accessibility.ts` — screen reader labels and hints

Never hardcode strings in components.

### Typography

Use the `T.*` helpers from `src/styles/typography.ts`:

```ts
T.button(C)   // button labels
T.meta(C)     // captions, hints
T.labelCaps(C) // uppercased labels
```

### Spacing

| Token | Use |
|---|---|
| `SR.*` | Responsive spacing for layout (scales with device width) |
| `S.*` | Fixed design units — avoid in new UI |
| `rs()` | One-off responsive size for non-spacing values |
| `rf()` | Responsive font size (respects OS accessibility scale) |
| `rlh()` | Responsive line height (maintains ratio after rf scaling) |

### Touch targets

All interactive elements must have a minimum hit area of **44 × 44 pt**. Use `hitSlop` on icon-only buttons.

### Theme

The app uses a semantic token system. Always reference tokens — never hardcode colours.

```ts
const { colors: C, tokens } = useAppTheme();

// Good
backgroundColor: tokens.surfaceRaised
color: C.textPrimary

// Bad
backgroundColor: "#1A1814"
color: "#FFFFFF"
```

Exception: semantic status colors used in the availability indicator (`#22C55E`, `#F59E0B`, `#EF4444`) are intentional, as they represent universal green/amber/red semantics not tied to the theme palette.

---

## PR checklist

Before opening a PR that touches UI:

- Verified on a small + large device class (e.g. iPhone SE + iPhone Pro Max, or small Android + tablet).
- Increased OS font size (Settings → Accessibility → Larger Text) and confirmed layouts hold.
- Reviewed the affected flows end-to-end: Start, Onboarding, Chat, Settings.
- All new user-facing strings are in `microcopy.ts` / `accessibility.ts`.
- No hardcoded colour literals outside of intentional semantic exceptions.

### Advisory guardrail scripts

```bash
npm -w brnr-mobile run check:copy    # flags potential hardcoded strings
npm -w brnr-mobile run check:ui      # flags potential hardcoded colour/spacing values
```

These are advisory — they flag suspicious patterns for manual review, not hard CI failures.

---

## Scripts

```bash
npm -w brnr-mobile start         # Start Expo dev server
npm -w brnr-mobile run ios       # Run on iOS Simulator
npm -w brnr-mobile run android   # Run on Android Emulator
npm -w brnr-mobile run typecheck # TypeScript check (no emit)
npm -w brnr-mobile run lint      # ESLint
npm -w brnr-mobile run test      # Jest tests
```

---

## Builds (EAS)

```bash
# Development build (installable on device, includes dev tools)
npx eas build -p ios --profile development
npx eas build -p android --profile development

# Preview build (installable APK/IPA, no dev tools)
npx eas build -p android --profile preview

# Production build (App Store / Play Store submission)
npx eas build -p ios --profile production
npx eas build -p android --profile production
```

EAS project ID: `2434738f-4d68-4150-b63d-3167ab357b0b`

---

## Troubleshooting

### Expo cache reset

If Metro gets stuck, modules fail to resolve, or you see stale UI:

```bash
rm -rf brnr-mobile/node_modules brnr-mobile/.expo
npm install
npm -w brnr-mobile start -- --clear
```

### Physical device can't reach the API

Use your machine's LAN IP or the Cloudflare tunnel URL. Update `src/config.ts` accordingly. Simulators can use `localhost`.

### Messages appear but are shown as locked / "setting up"

The peer's prekey bundle has not yet been received. This resolves automatically once the peer's client sends it (typically within seconds of connecting). If it persists, both clients should disconnect and reconnect.

### Push notifications not working in Expo Go

Push notifications require a native build. Use `eas build --profile development` for a development build on a physical device. The app will display an advisory message in Settings if running in Expo Go.

### App crashes on launch after a contracts change

Rebuild contracts before starting the app:

```bash
npm -w @brnr/contracts run build
npm -w brnr-mobile start -- --clear
```

## E2EE build requirements

- EAS runs `eas-build-pre-install` → `scripts/e2ee-verify.mjs`, which needs `ssh-keygen` and two
  EAS environment variables: `E2EE_SIGNER_FPS` (the pinned signer fingerprints) and
  `E2EE_MIN_VERSION` (the `@brnr/e2ee` version currently shipped; EAS has no git history for the
  downgrade check). `eas-build-post-install` builds `@brnr/contracts`.
- v2 needs native code (backup-exclusion module, Android data-extraction rules), so it ships as a
  binary with `runtimeVersion` 2.0.0, never as an update to an older binary.

