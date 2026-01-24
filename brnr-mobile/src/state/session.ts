import type { MessageEnvelope, UUID } from "@brnr/contracts";
import { DevicePlatform, MESSAGE_TTL_SEC } from "@brnr/contracts";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

export type SessionState = Readonly<{
  deviceId: UUID | null;
  accessToken: string | null;
  refreshToken: string | null;

  chatId: UUID | null;

  connectionStatus: ConnectionStatus;

  // In-memory only.
  messages: ReadonlyArray<MessageEnvelope>;
  tombstones: ReadonlySet<string>;

  // Correlation: clientMessageId -> messageId
  clientIdToServerId: ReadonlyMap<string, string>;
}>;

const initialState: SessionState = {
  deviceId: null,
  accessToken: null,
  refreshToken: null,
  chatId: null,
  connectionStatus: "disconnected",
  messages: [],
  tombstones: new Set<string>(),
  clientIdToServerId: new Map<string, string>(),
};

type Listener = () => void;

type PlaintextCacheEntry = Readonly<{
  plaintext: string;
  createdAt: string;
}>;

export const SECURESTORE_KEYS = {
  deviceId: "brnr:deviceId",
} as const;

const STORAGE = {
  plaintextPrefix: "brnr:plain:v1",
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

export function plaintextStorageKey(chatId: UUID, messageId: UUID): string {
  // Internal storage key; not a protocol identifier.
  return `${STORAGE.plaintextPrefix}:${chatId}:${messageId}`;
}

function isExpired(createdAtIso: string): boolean {
  const createdAtMs = Date.parse(createdAtIso);
  if (!Number.isFinite(createdAtMs)) return false;
  return Date.now() - createdAtMs > MESSAGE_TTL_SEC * 1000;
}

async function persistPlaintext(
  chatId: UUID,
  messageId: UUID,
  entry: PlaintextCacheEntry,
): Promise<void> {
  // Best-effort. Never log plaintext.
  try {
    if (isExpired(entry.createdAt)) return;
    await SecureStore.setItemAsync(
      plaintextStorageKey(chatId, messageId),
      JSON.stringify(entry),
    );
  } catch {
    // ignore
  }
}

async function loadPlaintext(
  chatId: UUID,
  messageId: UUID,
): Promise<PlaintextCacheEntry | null> {
  try {
    const raw = await SecureStore.getItemAsync(
      plaintextStorageKey(chatId, messageId),
    );
    if (!raw) return null;

    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return null;

    const plaintext = parsed["plaintext"];
    const createdAt = parsed["createdAt"];

    if (typeof plaintext !== "string") return null;
    if (typeof createdAt !== "string") return null;

    if (isExpired(createdAt)) {
      try {
        await SecureStore.deleteItemAsync(
          plaintextStorageKey(chatId, messageId),
        );
      } catch {
        // ignore
      }
      return null;
    }

    return { plaintext, createdAt };
  } catch {
    return null;
  }
}

class SessionStore {
  private state: SessionState = initialState;
  private listeners = new Set<Listener>();

  /**
   * Plaintext cache is intentionally NOT part of SessionState:
   * - it must not be serialized/logged accidentally
   * - it is an implementation detail
   */
  private plaintextByMessageId = new Map<UUID, PlaintextCacheEntry>();

  clearPlaintextCache(): void {
    this.plaintextByMessageId.clear();
  }

  /**
   * Best-effort deletion for persisted plaintext for known messageIds.
   * This is deterministic and avoids key enumeration.
   */
  async deletePersistedPlaintext(
    chatId: UUID,
    messageIds: ReadonlyArray<UUID>,
  ): Promise<void> {
    for (const mid of messageIds) {
      try {
        await SecureStore.deleteItemAsync(plaintextStorageKey(chatId, mid));
      } catch {
        // ignore
      }
    }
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

  setTokens(accessToken: string, refreshToken: string): void {
    this.state = { ...this.state, accessToken, refreshToken };
    this.emit();
  }

  setChatId(chatId: UUID | null): void {
    this.state = { ...this.state, chatId };
    this.emit();
  }

  setConnectionStatus(connectionStatus: ConnectionStatus): void {
    this.state = { ...this.state, connectionStatus };
    this.emit();
  }

  setMessages(messages: ReadonlyArray<MessageEnvelope>): void {
    this.state = { ...this.state, messages };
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
    this.emit();
  }

  applyTombstone(messageId: string): void {
    const nextTombs = new Set(this.state.tombstones);
    nextTombs.add(messageId);

    const nextMsgs = this.state.messages.filter(
      (m) => m.messageId !== messageId,
    );

    // Also prune plaintext cache (best-effort).
    this.plaintextByMessageId.delete(messageId as UUID);

    this.state = { ...this.state, tombstones: nextTombs, messages: nextMsgs };
    this.emit();
  }

  resetEphemeral(): void {
    this.state = {
      ...this.state,
      accessToken: null,
      refreshToken: null,
      chatId: null,
      connectionStatus: "disconnected",
      messages: [],
      tombstones: new Set<string>(),
      clientIdToServerId: new Map<string, string>(),
    };

    // Local-only cache reset too.
    this.plaintextByMessageId.clear();

    this.emit();
  }

  /**
   * Cache plaintext for a server messageId.
   * Encrypted-at-rest (SecureStore) + in-memory fast path.
   * Best-effort and TTL-aware.
   */
  setPlaintext(
    chatId: UUID,
    messageId: UUID,
    plaintext: string,
    createdAtIso: string,
  ): void {
    const entry: PlaintextCacheEntry = { plaintext, createdAt: createdAtIso };
    if (isExpired(entry.createdAt)) return;

    this.plaintextByMessageId.set(messageId, entry);
    void persistPlaintext(chatId, messageId, entry);

    // No emit required for correctness, but it helps UI update if it reads sync.
    this.emit();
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

  async hydratePlaintext(chatId: UUID, messageId: UUID): Promise<void> {
    const existing = this.plaintextByMessageId.get(messageId);
    if (existing && !isExpired(existing.createdAt)) return;

    const loaded = await loadPlaintext(chatId, messageId);
    if (!loaded) return;

    this.plaintextByMessageId.set(messageId, loaded);
    this.emit();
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
