# BRNR Mobile

Expo-managed React Native app for BRNR.

## What this app does

- Join or create a burner chat by **Chat ID**
- Real-time messaging over Socket.IO
- Matrix-inspired black/green UI
- Screen capture protection (best-effort) via Expo APIs

Privacy guardrails:

- No message-body persistence.
- No plaintext/ciphertext/token logging.

## Prerequisites

- Node.js (LTS recommended)
- npm
- Expo Go on a device, and/or iOS Simulator / Android Emulator

## Install (workspace)

From the repo root:

```bash
npm install
```

## Run

From the repo root:

```bash
npm -w brnr-mobile start
```

## API configuration

By default, the app points to:

- API: `http://localhost:3000`
- WS: `http://localhost:3000`

These defaults live in `src/config.ts`.

For **physical devices**, `localhost` will not work. Use your machine LAN IP instead (example):

- `http://192.168.0.10:3000`

## UI Tokens & Copy Rules

- All user-facing strings must live in `src/styles/microcopy.ts` (and `src/styles/accessibility.ts` for a11y copy).
- Use typography tokens (`T.*`) for text.
- Use scaled spacing tokens (`SR.*`) for layout spacing.
- `S.*` are design units and should not be used in new UI unless explicitly needed.
- Use `rs()` / `rf()` / `rlh()` only as a last resort for one-off cases.
- Touch targets must remain `>= 44`.

### PR checklist

- Verified on a small + large device class (or at least iPhone + small Android).
- Increased OS font size once and confirmed layouts still hold.
- Reviewed Start, Onboarding, Chat, and Settings flows.

### Advisory guardrail scripts

Run from repo root:

```bash
npm -w brnr-mobile run check:copy
npm -w brnr-mobile run check:ui
```

Notes:

- These checks are advisory seatbelts, not hard failures.
- They flag suspicious patterns for quick manual review.

## Troubleshooting

### Expo cache reset

If Metro gets stuck, modules fail to resolve, or you see stale UI:

```bash
cd brnr-mobile
rm -rf node_modules .expo .expo-shared
cd ..
npm install
npm -w brnr-mobile start -- --clear
```

### Redis not running (chat won't sync / send)

Symptoms:

- Send clears the composer but nothing shows up
- API logs show Redis connection errors

Fix:

```bash
docker ps --filter "name=brnr-redis"
# if not running:
docker run -d --name brnr-redis -p 6379:6379 redis:7
```

### API base URL issues (localhost vs LAN)

- **Simulators** can usually use `http://localhost:3000`.
- **Real devices** must use your machine LAN IP.

Update `brnr-mobile/src/config.ts` accordingly.

### Preview build

```bash
cd brnr-mobile
npx eas build -p android --profile preview
```
