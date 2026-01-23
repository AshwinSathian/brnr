import type { MessageEnvelope, UUID } from "@brnr/contracts";
import { DevicePlatform } from "@brnr/contracts";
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

function getClientMessageId(env: MessageEnvelope): string | null {
  const v = (env as any)?.clientMessageId;
  return typeof v === "string" && v.length > 0 ? v : null;
}

class SessionStore {
  private state: SessionState = initialState;
  private listeners = new Set<Listener>();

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
