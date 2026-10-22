# @brnr/contracts

TypeScript-only shared contracts for BRNR. Consumed by both `brnr-api` and `brnr-mobile`.

This package is the single source of truth for:

- Event names (WebSocket)
- Route constants (REST)
- DTO shapes (request and response types)
- Shared business constants (message TTL, chat ID format, length limits)

No side effects. Runtime code is limited to constants, validators and the shared E2EE flows in `src/e2ee/`. Keep it small and stable.

---

## Build

From the repo root:

```bash
npm -w @brnr/contracts run build
```

Output goes to `dist/`. Both the API and mobile app resolve `@brnr/contracts` to this compiled output.

Installs run no lifecycle scripts (`.npmrc`), so build contracts after every install and after every change.

---

## What's exported

### Chat ID

```ts
import { ChatId, CHAT_ID_LENGTH, CHAT_ID_REGEX, isValidChatId } from "@brnr/contracts";
```

| Export | Type | Value / Description |
|---|---|---|
| `ChatId` | `type` (opaque string) | Branded string type for a valid chat code |
| `CHAT_ID_LENGTH` | `number` | `12` |
| `CHAT_ID_REGEX` | `RegExp` | `/^[a-z0-9]{12}$/` |
| `isValidChatId(v)` | `(v: string) => v is ChatId` | Validates against regex |

### Limits

```ts
import { MESSAGE_TTL_SEC, MAX_MESSAGE_LEN } from "@brnr/contracts";
```

| Export | Value | Description |
|---|---|---|
| `MESSAGE_TTL_SEC` | `86400` | 24-hour Redis TTL for all messages |
| `MAX_MESSAGE_LEN` | `2000` | Maximum plaintext message length (characters) |
| `REDIS_PREFIX` | `"brnr:"` | Default Redis key namespace |

### REST — Auth (`/auth`)

```ts
import { BRNR_AUTH_ROUTES, BrnrBurnerResponseDto, BrnrRefreshResponseDto } from "@brnr/contracts";
```

### REST — Devices (`/devices`)

```ts
import {
  BRNR_DEVICES_ROUTES,
  DevicePlatform,
  BrnrDeviceRegisterRequestDto,
  BrnrDeviceRegisterResponseDto,
  BrnrDeviceAvailabilityRequestDto,
  BrnrDeviceAvailabilityResponseDto,
} from "@brnr/contracts";
```

### REST — Chats (`/chats`)

```ts
import {
  BRNR_CHATS_ROUTES,
  ChatRoomStatus,
  BrnrChatAvailabilityResponseDto,
} from "@brnr/contracts";
```

| Export | Description |
|---|---|
| `BRNR_CHATS_ROUTES.root` | `"chats"` |
| `BRNR_CHATS_ROUTES.availabilityPattern` | `":chatId/availability"` — for use in NestJS `@Get()` decorator |
| `BRNR_CHATS_ROUTES.availabilitySuffix` | `"availability"` — for client-side URL construction |
| `ChatRoomStatus` | `"open" \| "waiting" \| "full"` |
| `BrnrChatAvailabilityResponseDto` | `{ participantCount: 0 \| 1 \| 2, status: ChatRoomStatus }` |

### WebSocket — Chat (`/chat` namespace)

```ts
import { ChatEvents, MessageBodyType, DeleteCapabilityErrorCode } from "@brnr/contracts";
import type {
  ClientHelloPayload,
  ServerHelloPayload,
  MessageEnvelope,
  DeleteEnvelope,
  ParticipantJoinedPayload,
  ErrorPayload,
  SendMessagePayload,
  PrekeyBundlePublishPayload,
  PrekeyBundleRequestPayload,
  PrekeyBundleResponsePayload,
} from "@brnr/contracts";
```

`ChatEvents` enum contains all event name strings (e.g. `ChatEvents.ClientHello`, `ChatEvents.ServerHello`, etc.).

> There is no `/matchmaking` namespace or random-match feature in the current codebase — it shipped in `0.9.0` and was removed as part of the ephemeral-messaging relaunch (see [CHANGELOG.md](../CHANGELOG.md)). BRNR is chat-code-only: create or join a room by its 12-character id.

### E2EE types

```ts
import type {
  ParticipantId,
  DeviceKeyBundleV1,
  E2eeDoubleRatchetMessage,
  E2eeAssociatedData,
  E2eeHandshakeInit,
} from "@brnr/contracts";
import { PARTICIPANT_ID_REGEX } from "@brnr/contracts";
```

E2EE wire types are v2 (`PublishedDeviceBundle`, `PrekeyBundlePublishPayloadV2`, `PrekeyBundleResponsePayloadV2`, `OneTimePrekeysPublishPayloadV2`, `E2EE_PROTOCOL`, `MAX_E2EE_BODY_BYTES`).

## Shared E2EE flows (`src/e2ee/`)

The one implementation of BRNR's caller-side `@brnr/e2ee` flows, used by both clients: `receiveMessage` (SPEC §8.3), `sendText`, `maintainSession` (recovery, refresh and the control message, §8.4), `deleteConversationSession` (§8.5), `nextChatPin` (TOFU per chat), `brnrSafetyNumber` and `refreshPrekeys` (SPK/OTP lifecycle). This is the only part of the package with runtime behaviour beyond constants.

---

## Usage patterns

### Client-side URL construction

```ts
// GET /chats/{chatId}/availability
const path = `${BRNR_CHATS_ROUTES.root}/${chatId}/${BRNR_CHATS_ROUTES.availabilitySuffix}`;

// POST /devices/register
const path = `${BRNR_DEVICES_ROUTES.root}/${BRNR_DEVICES_ROUTES.register}`;
```

### NestJS controller

```ts
@Controller(BRNR_CHATS_ROUTES.root)
export class ChatsController {
  @Get(BRNR_CHATS_ROUTES.availabilityPattern)
  getAvailability(@Param('chatId') chatId: string): BrnrChatAvailabilityResponseDto { ... }
}
```

### Chat ID validation

```ts
if (!isValidChatId(input)) {
  // reject — not 12 lowercase alphanumeric chars
}
```

---

## Adding to this package

1. Edit or add files under `src/`.
2. Export from `src/index.ts`.
3. Run `npm -w @brnr/contracts run build` to verify the output compiles.
4. Both the API and mobile packages pick up the change automatically (they resolve the workspace package).

**Do not add runtime behaviour, side effects, or npm dependencies beyond `class-validator` / `class-transformer`** (required for NestJS DTO validation decorators). This package must remain importable in both a NestJS and a React Native environment without polyfill overhead.

---

## Troubleshooting

### Type errors across packages after editing contracts

Rebuild contracts first:

```bash
npm -w @brnr/contracts run build
```

### Clean rebuild

```bash
rm -rf brnr-contracts/dist
npm -w @brnr/contracts run build
```
