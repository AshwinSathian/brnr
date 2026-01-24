# BRNR API Runbook (v1)

BRNR is a minimal, real-time, burner chat backend.

- Transport: **Socket.IO** (`/chat` namespace)
- Storage: **Redis** only (no database)
- Message retention: **24 hours** (strict TTL)
- Push notifications: optional, gated by `PUSH_ENABLED`

## Prerequisites

- Node.js (LTS recommended)
- npm
- Redis (local or Docker)

If you want to run the mobile app alongside the API:

- Expo CLI via the project scripts (no global install required)
- iOS Simulator (Xcode) and/or Android emulator (Android Studio), or a physical device with Expo Go

## Install (workspace)

From the repo root:

```bash
npm install
```
