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
  CreateChatRequestDto,
  CreateChatResponseDto,
  ChatAvailabilityRequestDto,
  ChatAvailabilityResponseDto,
} from "@brnr/contracts";
```

| Export | Description |
|---|---|
| `BRNR_CHATS_ROUTES.root` | `"chats"`; `POST /chats` creates a chat and binds seat 1 to `deviceId`, `boxPk` and `seatSecretHash` |
| `BRNR_CHATS_ROUTES.availability` | `"availability"`; `POST /chats/availability` with the code in the body |
| `ChatAvailabilityResponseDto` | `{ status: "not_found" \| "waiting" \| "unavailable", bundle?: Bundle }`; `bundle` is the creator's public bundle, sent only while seat 2 is free |

### WebSocket — Chat (`/chat` namespace)

```ts
import { ChatEvents, MessageBodyType, DeleteCapabilityErrorCode } from "@brnr/contracts";
import type {
  ClientHelloPayload,
  ClientHelloAck,
  MessageEnvelope,
  DeleteEnvelope,
  ParticipantJoinedPayload,
  ErrorPayload,
  SendMessagePayload,
  PrekeyBundlePublishPayload,
} from "@brnr/contracts";
```

`ChatEvents` enum contains all event name strings (e.g. `ChatEvents.ClientHello`, `ChatEvents.PrekeyBundlePublish`).

> There is no `/matchmaking` namespace or random-match feature in the current codebase — it shipped in `0.9.0` and was removed as part of the ephemeral-messaging relaunch (see [CHANGELOG.md](../CHANGELOG.md)). BRNR is chat-code-only: create or join a room by its 12-character id.

### E2EE wire types (protocol 3, brnr-e2ee 2.0)

```ts
import { E2EE_PROTOCOL, MAX_E2EE_BODY_BYTES, PARTICIPANT_ID_REGEX } from "@brnr/contracts";
import type { E2eeDevice, ParticipantId, PrekeyBundlePublishPayload } from "@brnr/contracts";
```

| Export | Description |
|---|---|
| `E2EE_PROTOCOL` | `3`; sent in ClientHello, any other value gets `CLIENT_OUTDATED` |
| `E2eeDevice` | `{ deviceId, boxPk }`; the chat-scoped device the seat binds |
| `PrekeyBundlePublishPayload` | `{ v: 3, chatId, participantId, bundle }`; only the creator's seat may publish, and the first publish wins |
| `MAX_E2EE_BODY_BYTES` | `16384`; cap on one message body, equal to brnr-e2ee's `MAX_WIRE_BYTES` |

`Bundle`, `MessageV3` and `ReportDisclosure` come from `brnr-e2ee` itself.

## Shared E2EE flows (`src/e2ee/`)

BRNR's caller-side `brnr-e2ee` 2.0 flows, written once for every client. Each chat has its own identity and one session; the creator is the responder and the joiner founds the session from the invite in the link.

| Export | What it does |
|---|---|
| `openConversation(e2ee, self, conversationId)` | The creator's prekey (`PREKEY_ID`, never rotated), the bundle it publishes and the invite for the link |
| `sendText(ctx, conversationId, text, found?)` | Encrypts on the chat's session; with no session, `found` (`Founding`: bundle, commitment, psk) founds it. Returns null with neither |
| `receiveMessage(ctx, conversationId, senderDeviceId, message)` | Decrypts, accepting the session if this device has none. A failure is dropped and changes nothing |
| `sessionStatus(ctx, conversationId)` | `"none"`, `"ok"` or `"lost"` (a stored state that no longer parses) |
| `sessionSafetyNumber(ctx, conversationId)` | Safety number v2 of the session, or null |
| `CONTROL_CONNECT`, `isControlMessage` | The hidden connect control each side sends once the session exists, and its matcher |
| `brnrAd`, `utf8Encode`, `utf8DecodeStrict` | Associated data with the recipient's device id, and UTF-8 helpers that work without `TextDecoder` |

`ctx` is `BrnrE2ee`: `{ e2ee, store, self }`. Every encrypt and decrypt runs inside `withSession`. This is the only part of the package with runtime behaviour beyond constants and validators.

---

## Usage patterns

### Client-side URL construction

```ts
// POST /chats/availability (the code goes in the body)
const path = `${BRNR_CHATS_ROUTES.root}/${BRNR_CHATS_ROUTES.availability}`;

// POST /devices/register
const path = `${BRNR_DEVICES_ROUTES.root}/${BRNR_DEVICES_ROUTES.register}`;
```

### NestJS controller

```ts
@Controller(BRNR_CHATS_ROUTES.root)
export class ChatsController {
  @Post(BRNR_CHATS_ROUTES.availability)
  availability(@Body() body: ChatAvailabilityRequestDto): Promise<ChatAvailabilityResponseDto> { ... }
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
