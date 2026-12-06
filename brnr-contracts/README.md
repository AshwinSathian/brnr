# @brnr/contracts

TypeScript-only shared contracts for BRNR. Consumed by `brnr-worker` and `brnr-web`
(`brnr-mobile` still imports an older shape and no longer compiles).

This package is the single source of truth for:

- The room socket's frames, event names, acks, error codes and close codes
- The REST bodies `brnr-worker` answers (`/v1/chats`, `/v1/chats/availability`, `/v1/chats/reports`)
- Shared business constants (chat TTLs, chat code format, length limits)
- The shared E2EE flows in `src/e2ee/`

No side effects. Runtime code is limited to constants, validators, `roomRef` and the shared E2EE
flows. Keep it small and stable.

---

## Build

From the repo root:

```bash
npm -w @brnr/contracts run build
```

Output goes to `dist/`. Installs run no lifecycle scripts (`.npmrc`), so build contracts after
every install and after every change.

---

## What's exported

### Chat code and room

| Export | Description |
|---|---|
| `CHAT_ID_LENGTH`, `CHAT_ID_ALPHABET`, `CHAT_ID_REGEX` | 12 characters of lowercase Crockford base32 (60 bits) |
| `isValidChatId(v)`, `normalizeChatCode(input)` | Validate a code; read one from typed or pasted text |
| `roomRef(code)` | `base64url(SHA-256("brnr-room|" + code))`, the name of the chat's Durable Object |
| `roomSocketPath(ref)` | `/v1/rooms/<roomRef>/ws`; the code never appears in a URL |

### Socket (`src/ws/`)

One JSON text frame per event, `{id?, ev, data}`; an acked frame comes back as
`{id, ev: "ack", data}` (`ACK_EVENT`). The text frame `ping` (`PING_FRAME`) is answered with
`pong`. `ChatEvents` holds every event name, `ServerToClientEvents` and `ClientToServerEvents`
type their payloads and acks, and `RoomCloseCode` names the close codes the room uses.

### REST (`src/rest/`)

`CreateChatResponseDto`, `ChatAvailabilityResponseDto`, `ReportResponseDto`, the seat secret and
box key formats, and the report limits. brnr-worker checks request bodies itself.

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

## Adding to this package

1. Edit or add files under `src/`.
2. Export from `src/index.ts`.
3. Run `npm -w @brnr/contracts run build`, then `npm run typecheck`.

Do not add runtime dependencies beyond `brnr-e2ee`: the package runs in the browser and in
Workers.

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
