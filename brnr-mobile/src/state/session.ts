import type { ChatId, MessageEnvelope, RandomMatchFoundPayload, UUID } from "@brnr/contracts";
import {
  DevicePlatform,
  MESSAGE_TTL_SEC,
  MessageBodyType,
} from "@brnr/contracts";
import { Platform } from "react-native";

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

export type MatchmakingStatus = "idle" | "queued" | "matched" | "error";

export type SessionState = Readonly<{
  deviceId: UUID | null;
  accessToken: string | null;
  refreshToken: string | null;
  accessTokenExpiresAtMs: number | null;

  chatId: ChatId | null;
  chatParticipantId: string | null;

  connectionStatus: ConnectionStatus;

  // In-memory only.
  messages: ReadonlyArray<MessageEnvelope>;
  tombstones: ReadonlySet<string>;

  // Messages whose E2EE decryption timed out — shown with a distinct error label.
  decryptionFailedIds: ReadonlySet<string>;

  // Messages that were burned after reading — shown with "Opened and burned" indicator.
  burnedIds: ReadonlySet<string>;

  // Correlation: clientMessageId -> messageId
  clientIdToServerId: ReadonlyMap<string, string>;

  // Matchmaking state
  matchmakingStatus: MatchmakingStatus;
  pendingRandomChat: RandomMatchFoundPayload | null;
}>;

const initialState: SessionState = {
  deviceId: null,
  accessToken: null,
  refreshToken: null,
  accessTokenExpiresAtMs: null,
  chatId: null,
  chatParticipantId: null,
  connectionStatus: "disconnected",
  messages: [],
  tombstones: new Set<string>(),
  decryptionFailedIds: new Set<string>(),
  burnedIds: new Set<string>(),
  clientIdToServerId: new Map<string, string>(),
  matchmakingStatus: "idle",
  pendingRandomChat: null,
};

type Listener = () => void;

type PlaintextCacheEntry = Readonly<{
  plaintext: string;
  createdAt: string;
}>;

type PendingPlaintextEntry = Readonly<{
  plaintext: string;
  createdAt: string;
  status: "pending" | "sent" | "failed";
  serverMessageId?: UUID;
}>;

type DeleteTokenCacheEntry = Readonly<{
  token: string;
  createdAt: string;
}>;

export const SECURESTORE_KEYS = {
  deviceId: "brnr:deviceId",
  wakeToken: "brnr:wakeToken",
} as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function getClientMessageId(env: MessageEnvelope): string | null {
  // Back-compat: clientMessageId is optional. Avoid any.
  const maybe = env as unknown;
  if (!isRecord(maybe)) return null;
  const v = maybe["clientMessageId"];
  return typeof v === "string" && v.length > 0 ? v : null;
}

function sameEnvelope(a: MessageEnvelope, b: MessageEnvelope): boolean {
  return (
    a.messageId === b.messageId &&
    a.createdAt === b.createdAt &&
    a.senderDeviceId === b.senderDeviceId &&
    a.bodyType === b.bodyType &&
    a.body === b.body &&
    a.plaintextLen === b.plaintextLen &&
    a.plaintextLenBucket === b.plaintextLenBucket &&
    getClientMessageId(a) === getClientMessageId(b)
  );
}

function isExpired(createdAtIso: string): boolean {
  const createdAtMs = Date.parse(createdAtIso);
  if (!Number.isFinite(createdAtMs)) return false;
  return Date.now() - createdAtMs > MESSAGE_TTL_SEC * 1000;
}

class SessionStore {
  private state: SessionState = initialState;
  private listeners = new Set<Listener>();

  /**
   * Message body caches are intentionally NOT part of SessionState:
   * - they must not be serialized/logged accidentally
   * - they are an implementation detail
   * - they must be wiped on panic/disconnect/chat switches
   */
  private plaintextByMessageId = new Map<UUID, PlaintextCacheEntry>();
  private pendingByClientMessageId = new Map<UUID, PendingPlaintextEntry>();
  private deleteTokenByMessageId = new Map<UUID, DeleteTokenCacheEntry>();
  private pendingDeleteTokenByClientMessageId = new Map<
    UUID,
    DeleteTokenCacheEntry
  >();

  clearMessageContentCaches(): void {
    this.plaintextByMessageId.clear();
    this.pendingByClientMessageId.clear();
    this.deleteTokenByMessageId.clear();
    this.pendingDeleteTokenByClientMessageId.clear();
  }

  private clearChatStateInternal(): void {
    this.state = {
      ...this.state,
      chatId: null,
      chatParticipantId: null,
      connectionStatus: "disconnected",
      messages: [],
      tombstones: new Set<string>(),
      decryptionFailedIds: new Set<string>(),
      burnedIds: new Set<string>(),
      clientIdToServerId: new Map<string, string>(),
    };
    this.clearMessageContentCaches();
  }

  clearChatState(): void {
    this.clearChatStateInternal();
    this.emit();
  }

  private cachePlaintextFromEnvelope(env: MessageEnvelope): void {
    if (env.bodyType !== MessageBodyType.Plaintext) return;

    const entry: PlaintextCacheEntry = {
      plaintext: env.body,
      createdAt: env.createdAt,
    };

    if (isExpired(entry.createdAt)) return;

    this.plaintextByMessageId.set(env.messageId, entry);
  }

  cacheDecryptedPlaintext(
    messageId: UUID,
    plaintext: string,
    createdAtIso: string,
  ): void {
    const entry: PlaintextCacheEntry = {
      plaintext,
      createdAt: createdAtIso,
    };
    if (isExpired(entry.createdAt)) return;
    this.plaintextByMessageId.set(messageId, entry);
    // Cache updates must still publish a fresh snapshot reference so
    // subscribers rerender message rows that read plaintext from cache.
    this.state = { ...this.state };
    this.emit();
  }

  getSnapshot(): SessionState {
    return this.state;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  setDeviceId(deviceId: UUID): void {
    this.state = { ...this.state, deviceId };
    this.emit();
  }

  setTokens(
    accessToken: string,
    refreshToken: string,
    accessTokenExpiresAtMs: number | null,
  ): void {
    this.state = {
      ...this.state,
      accessToken,
      refreshToken,
      accessTokenExpiresAtMs,
    };
    this.emit();
  }

  setChatId(chatId: ChatId | null): void {
    const sameChat = this.state.chatId === chatId;
    // Any chat transition is a hard boundary: wipe all message body caches.
    if (!sameChat) {
      this.clearMessageContentCaches();
    }
    this.state = {
      ...this.state,
      chatId,
      chatParticipantId: sameChat ? this.state.chatParticipantId : null,
    };
    this.emit();
  }

  setChatParticipantId(participantId: string | null): void {
    if (this.state.chatParticipantId === participantId) return;
    this.state = { ...this.state, chatParticipantId: participantId };
    this.emit();
  }

  setConnectionStatus(connectionStatus: ConnectionStatus): void {
    if (this.state.connectionStatus === connectionStatus) return;
    this.state = { ...this.state, connectionStatus };
    this.emit();
  }

  setMessages(messages: ReadonlyArray<MessageEnvelope>): void {
    this.state = { ...this.state, messages };
    for (const msg of messages) {
      this.cachePlaintextFromEnvelope(msg);
    }
    this.emit();
  }

  upsertMessage(env: MessageEnvelope): void {
    if (this.state.tombstones.has(env.messageId)) return;

    // If server includes clientMessageId, update correlation map.
    const clientId = getClientMessageId(env);
    let nextMap = this.state.clientIdToServerId;
    if (clientId) {
      const map = new Map(nextMap);
      map.set(clientId, env.messageId);
      nextMap = map;
    }

    const existingIdx = this.state.messages.findIndex(
      (m) => m.messageId === env.messageId,
    );
    let nextMsgs: MessageEnvelope[];

    if (existingIdx >= 0) {
      nextMsgs = this.state.messages.slice();
      nextMsgs[existingIdx] = env;
    } else {
      nextMsgs = [...this.state.messages, env];
    }

    nextMsgs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    this.state = {
      ...this.state,
      messages: nextMsgs,
      clientIdToServerId: nextMap,
    };

    this.cachePlaintextFromEnvelope(env);

    // Opportunistically reconcile pending plaintext if this is an echo/ack.
    if (clientId) {
      this.reconcilePendingToServer(
        clientId as UUID,
        env.messageId,
        env.createdAt,
      );
    }

    this.emit();
  }

  upsertMessages(envelopes: ReadonlyArray<MessageEnvelope>): void {
    if (envelopes.length === 0) return;

    const nextMsgs = this.state.messages.slice();
    const indexByMessageId = new Map<string, number>();
    for (let i = 0; i < nextMsgs.length; i += 1) {
      indexByMessageId.set(nextMsgs[i].messageId, i);
    }

    const nextMap = new Map(this.state.clientIdToServerId);
    let mapChanged = false;
    let messagesChanged = false;

    for (const env of envelopes) {
      if (this.state.tombstones.has(env.messageId)) continue;

      const clientId = getClientMessageId(env);
      if (clientId) {
        if (nextMap.get(clientId) !== env.messageId) {
          mapChanged = true;
        }
        nextMap.set(clientId, env.messageId);
      }

      const existingIdx = indexByMessageId.get(env.messageId);
      if (existingIdx === undefined) {
        nextMsgs.push(env);
        indexByMessageId.set(env.messageId, nextMsgs.length - 1);
        messagesChanged = true;
        this.cachePlaintextFromEnvelope(env);
        if (clientId) {
          this.reconcilePendingToServer(clientId as UUID, env.messageId, env.createdAt);
        }
        continue;
      }

      const existing = nextMsgs[existingIdx];
      if (sameEnvelope(existing, env)) continue;

      nextMsgs[existingIdx] = env;
      messagesChanged = true;
      this.cachePlaintextFromEnvelope(env);
      if (clientId) {
        this.reconcilePendingToServer(clientId as UUID, env.messageId, env.createdAt);
      }
    }

    if (!messagesChanged && !mapChanged) return;
    if (messagesChanged) {
      nextMsgs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    }

    this.state = {
      ...this.state,
      messages: nextMsgs,
      clientIdToServerId: nextMap,
    };
    this.emit();
  }

  markDecryptionFailed(messageId: string): void {
    if (this.state.decryptionFailedIds.has(messageId)) return;
    const nextFailed = new Set(this.state.decryptionFailedIds);
    nextFailed.add(messageId);
    this.state = { ...this.state, decryptionFailedIds: nextFailed };
    this.emit();
  }

  applyTombstone(messageId: string): void {
    const nextTombs = new Set(this.state.tombstones);
    nextTombs.add(messageId);

    const msg = this.state.messages.find(m => m.messageId === messageId);
    // Sender's burned messages stay in the list as "Opened and burned" placeholder.
    const isSenderBurned = msg?.burnAfterReading === true && msg.senderDeviceId === this.state.deviceId;

    const nextBurned = isSenderBurned
      ? new Set([...this.state.burnedIds, messageId])
      : this.state.burnedIds;

    // Keep sender's burned messages in the array so the UI can render the "Opened and burned" state.
    const nextMsgs = isSenderBurned
      ? this.state.messages
      : this.state.messages.filter(m => m.messageId !== messageId);

    // Also prune local caches (best-effort).
    this.plaintextByMessageId.delete(messageId as UUID);
    this.deleteTokenByMessageId.delete(messageId as UUID);

    this.state = { ...this.state, tombstones: nextTombs, burnedIds: nextBurned, messages: nextMsgs };
    this.emit();
  }

  resetEphemeral(): void {
    this.clearChatStateInternal();
    this.state = {
      ...this.state,
      accessToken: null,
      refreshToken: null,
      accessTokenExpiresAtMs: null,
      deviceId: null,
    };
    this.emit();
  }

  setMatchmakingStatus(status: MatchmakingStatus): void {
    if (this.state.matchmakingStatus === status) return;
    this.state = { ...this.state, matchmakingStatus: status };
    this.emit();
  }

  setPendingRandomChat(payload: RandomMatchFoundPayload | null): void {
    this.state = { ...this.state, pendingRandomChat: payload };
    this.emit();
  }

  clearMatchmakingState(): void {
    if (
      this.state.matchmakingStatus === "idle" &&
      this.state.pendingRandomChat === null
    )
      return;
    this.state = {
      ...this.state,
      matchmakingStatus: "idle",
      pendingRandomChat: null,
    };
    this.emit();
  }

  /**
   * Pending plaintext for immediate UI feedback.
   * This is NEVER persisted and must be wiped on any state reset.
   */
  setPendingPlaintext(
    clientMessageId: UUID,
    plaintext: string,
    createdAtIso: string,
  ): void {
    const entry: PendingPlaintextEntry = {
      plaintext,
      createdAt: createdAtIso,
      status: "pending",
    };
    if (isExpired(entry.createdAt)) return;
    this.pendingByClientMessageId.set(clientMessageId, entry);
    this.emit();
  }

  setPendingDeleteToken(
    clientMessageId: UUID,
    token: string,
    createdAtIso: string,
  ): void {
    const entry: DeleteTokenCacheEntry = {
      token,
      createdAt: createdAtIso,
    };
    if (isExpired(entry.createdAt)) return;
    this.pendingDeleteTokenByClientMessageId.set(clientMessageId, entry);
    this.emit();
  }

  markPendingFailed(clientMessageId: UUID): void {
    const existing = this.pendingByClientMessageId.get(clientMessageId);
    if (!existing) return;
    this.pendingByClientMessageId.set(clientMessageId, {
      ...existing,
      status: "failed",
    });
    this.emit();
  }

  markPendingSent(clientMessageId: UUID, serverMessageId?: UUID): void {
    const existing = this.pendingByClientMessageId.get(clientMessageId);
    if (!existing) return;
    this.pendingByClientMessageId.set(clientMessageId, {
      ...existing,
      status: "sent",
      serverMessageId,
    });
    this.emit();
  }

  /**
   * Move/associate pending plaintext to the server messageId.
   * Ensures we don't show duplicates and we never fall back to "Encrypted message".
   */
  reconcilePendingToServer(
    clientMessageId: UUID,
    serverMessageId: UUID,
    serverCreatedAtIso: string,
  ): void {
    const pending = this.pendingByClientMessageId.get(clientMessageId);
    if (!pending) return;

    const entry: PlaintextCacheEntry = {
      plaintext: pending.plaintext,
      createdAt: serverCreatedAtIso,
    };

    if (!isExpired(entry.createdAt)) {
      this.plaintextByMessageId.set(serverMessageId, entry);
    }

    this.pendingByClientMessageId.delete(clientMessageId);

    const pendingDeleteToken =
      this.pendingDeleteTokenByClientMessageId.get(clientMessageId);
    if (!pendingDeleteToken) return;
    if (!isExpired(serverCreatedAtIso)) {
      this.deleteTokenByMessageId.set(serverMessageId, {
        token: pendingDeleteToken.token,
        createdAt: serverCreatedAtIso,
      });
    }
    this.pendingDeleteTokenByClientMessageId.delete(clientMessageId);
  }

  getPlaintextSync(messageId: UUID): string | undefined {
    const entry = this.plaintextByMessageId.get(messageId);
    if (!entry) return undefined;
    if (isExpired(entry.createdAt)) {
      this.plaintextByMessageId.delete(messageId);
      return undefined;
    }
    return entry.plaintext;
  }

  getPendingSync(clientMessageId: UUID): PendingPlaintextEntry | undefined {
    const entry = this.pendingByClientMessageId.get(clientMessageId);
    if (!entry) return undefined;
    if (isExpired(entry.createdAt)) {
      this.pendingByClientMessageId.delete(clientMessageId);
      return undefined;
    }
    return entry;
  }

  getDeleteTokenSync(messageId: UUID): string | undefined {
    const entry = this.deleteTokenByMessageId.get(messageId);
    if (!entry) return undefined;
    if (isExpired(entry.createdAt)) {
      this.deleteTokenByMessageId.delete(messageId);
      return undefined;
    }
    return entry.token;
  }
}

export const sessionStore = new SessionStore();

export function getDevicePlatform(): DevicePlatform {
  if (Platform.OS === "ios") return DevicePlatform.Ios;
  return DevicePlatform.Android;
}

export function computeSinceISO(
  messages: ReadonlyArray<MessageEnvelope>,
): string | undefined {
  if (messages.length === 0) return undefined;
  const last = messages[messages.length - 1];
  return last?.createdAt;
}
