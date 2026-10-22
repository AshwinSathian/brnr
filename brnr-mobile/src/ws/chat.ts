import type {
  ChatId,
  ClientHelloPayload,
  DeleteEnvelope,
  DeleteMessageAck,
  DeleteMessagePayload,
  ErrorPayload,
  MessageBurnPayload,
  MessageEnvelope,
  MessageSeenPayloadV1,
  OneTimePrekeysPublishPayloadV2,
  ParticipantJoinedPayload,
  PrekeyBundlePublishPayloadV2,
  PrekeyBundleRequestPayload,
  PrekeyBundleResponsePayloadV2,
  SendMessageAck,
  SendMessagePayload,
  ServerHelloPayload,
  TypingPayload,
} from "@brnr/contracts";
import { ChatEvents } from "@brnr/contracts";
import { io, type Socket } from "socket.io-client";
import { CONFIG } from "../config";
import { Copy } from "../styles/microcopy";

type Handlers = Readonly<{
  onServerHello: (payload: ServerHelloPayload) => void;
  onMessageCreated: (env: MessageEnvelope) => void;
  onMessageDeleted: (payload: DeleteEnvelope) => void;
  onError: (payload: ErrorPayload) => void;
  onChatWiped: (payload: { chatId: ChatId }) => void;
  onParticipantJoined: (payload: ParticipantJoinedPayload) => void;
  onPrekeyBundleRequest: (payload: PrekeyBundleRequestPayload) => void;
  onPrekeyBundleResponse: (payload: PrekeyBundleResponsePayloadV2) => void;
  onTypingStart: (payload: TypingPayload) => void;
  onTypingStop: (payload: TypingPayload) => void;
  onMessageSeen: (payload: MessageSeenPayloadV1) => void;
  onConnect: () => void;
  onDisconnect: () => void;
}>;

function chatNamespaceUrl(): string {
  const base = CONFIG.WS_BASE_URL.replace(/\/+$/, "");
  return `${base}/chat`;
}

function normalizeBaseUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  return trimmed;
}

function swapHostname(base: string, host: string): string | null {
  try {
    const url = new URL(base);
    url.hostname = host;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function buildNamespaceUrlCandidates(): string[] {
  const bases = new Set<string>();
  const wsBase = normalizeBaseUrl(CONFIG.WS_BASE_URL);
  const apiBase = normalizeBaseUrl(CONFIG.API_BASE_URL);

  if (wsBase) bases.add(wsBase);
  if (apiBase) bases.add(apiBase);

  for (const base of [...bases]) {
    try {
      const url = new URL(base);
      if (url.hostname === "localhost") {
        const alt = swapHostname(base, "127.0.0.1");
        if (alt) bases.add(alt);
      } else if (url.hostname === "127.0.0.1") {
        const alt = swapHostname(base, "localhost");
        if (alt) bases.add(alt);
      }
    } catch {
      // Ignore malformed URL and let connect error surface.
    }
  }

  if (bases.size === 0) {
    const fallback = normalizeBaseUrl(chatNamespaceUrl().replace(/\/chat$/, ""));
    if (fallback) bases.add(fallback);
  }

  return [...bases].map((base) => `${base.replace(/\/+$/, "")}/chat`);
}

function ackOk(ack: unknown): boolean {
  if (ack === true) return true;
  if (!ack || typeof ack !== "object") return false;
  const a = ack as Record<string, unknown>;
  if (a.ok === true) return true;
  if (a.success === true) return true;
  if (typeof a.status === "string" && a.status.toLowerCase() === "ok")
    return true;
  return false;
}

function asErrorPayload(raw: unknown): ErrorPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Record<string, unknown>;
  const codeValue = candidate.code ?? candidate.errorCode;
  if (typeof codeValue !== "string") {
    const ok = candidate.ok;
    if (ok === false) {
      const message =
        typeof candidate.message === "string"
          ? candidate.message
          : Copy.errors.sendFailedCheckConnectionRetry;
      return { code: "INTERNAL", message };
    }
    return null;
  }
  const message =
    typeof candidate.message === "string" ? candidate.message : undefined;
  return { code: codeValue as ErrorPayload["code"], message };
}

export type ChatSocketClient = Readonly<{
  connect: () => void;
  disconnect: () => void;
  destroy: () => void;
  isConnected: () => boolean;
  clientHello: (payload: ClientHelloPayload) => void;
  sendMessage: (payload: SendMessagePayload) => Promise<SendMessageAck>;
  deleteMessage: (payload: DeleteMessagePayload) => Promise<DeleteMessageAck>;
  panicWipe: (payload: { chatId: ChatId }) => Promise<void>;
  prekeyBundlePublish: (payload: PrekeyBundlePublishPayloadV2) => void;
  prekeyBundleRequest: (payload: PrekeyBundleRequestPayload) => void;
  oneTimePrekeysPublish: (payload: OneTimePrekeysPublishPayloadV2) => void;
  typingStart: (payload: TypingPayload) => void;
  typingStop: (payload: TypingPayload) => void;
  messageSeen: (payload: MessageSeenPayloadV1) => void;
  messageBurn: (payload: MessageBurnPayload) => void;
}>;

export function createChatSocket(handlers: Handlers): ChatSocketClient {
  const namespaceUrls = buildNamespaceUrlCandidates();
  let socketIndex = 0;
  let connectRequested = false;

  function buildSocket(url: string): Socket {
    return io(url, {
      autoConnect: false,
      path: "/socket.io",
      transports: ["websocket", "polling"],
      timeout: 6000,
      reconnection: false,
      forceNew: true,
    });
  }

  function buildNextSocket(startIdx: number): { socket: Socket; index: number } {
    for (let i = startIdx; i < namespaceUrls.length; i += 1) {
      try {
        return { socket: buildSocket(namespaceUrls[i] as string), index: i };
      } catch {
        if (__DEV__) {
          console.debug("[chat-ws] invalid_url", namespaceUrls[i] ?? "unknown");
        }
      }
    }
    return { socket: buildSocket(chatNamespaceUrl()), index: startIdx };
  }

  const initial = buildNextSocket(socketIndex);
  let socket: Socket = initial.socket;
  socketIndex = initial.index;

  let queuedHello: ClientHelloPayload | null = null;
  let ready = false;

  function attachSocketHandlers(s: Socket): void {
    s.on("connect", () => {
      ready = false;
      if (queuedHello) {
        s.emit(ChatEvents.ClientHello, queuedHello);
        queuedHello = null;
      }
      handlers.onConnect();
    });

    s.on("disconnect", () => {
      ready = false;
      handlers.onDisconnect();
    });

    s.on("connect_error", (err: Error) => {
      ready = false;

      // In dev, recover automatically from common localhost resolution mismatch.
      if (!s.connected && socketIndex + 1 < namespaceUrls.length) {
        const failedUrl = namespaceUrls[socketIndex] ?? "unknown";
        const next = buildNextSocket(socketIndex + 1);
        const nextUrl = namespaceUrls[next.index] ?? "unknown";
        if (__DEV__) {
          console.debug("[chat-ws] connect_error", err.message ?? "unknown");
          console.debug("[chat-ws] retry_with_fallback", failedUrl, "=>", nextUrl);
        }
        s.removeAllListeners();
        s.disconnect();
        socket = next.socket;
        socketIndex = next.index;
        attachSocketHandlers(socket);
        if (connectRequested) {
          socket.connect();
        }
        return;
      }

      const attempted = namespaceUrls.slice(0, socketIndex + 1).join(" , ");
      const payload: ErrorPayload = {
        code: "INTERNAL",
        message:
          err.message && err.message.length > 0
            ? Copy.errors.connectionFailedWithReason(err.message)
            : Copy.errors.connectionFailedTryAgain,
      };
      if (__DEV__) {
        console.debug("[chat-ws] connect_error_final", payload.message);
        console.debug("[chat-ws] attempted_urls", attempted);
      }
      handlers.onError(payload);
    });

    s.on(ChatEvents.ServerHello, (payload: ServerHelloPayload) => {
      ready = true;
      handlers.onServerHello(payload);
    });
    s.on(ChatEvents.MessageCreated, handlers.onMessageCreated);
    s.on(ChatEvents.MessageDeleted, handlers.onMessageDeleted);
    s.on(ChatEvents.ChatWiped, handlers.onChatWiped);
    s.on(ChatEvents.ParticipantJoined, handlers.onParticipantJoined);
    s.on(ChatEvents.PrekeyBundleRequest, handlers.onPrekeyBundleRequest);
    s.on(ChatEvents.PrekeyBundleResponse, handlers.onPrekeyBundleResponse);
    s.on(ChatEvents.TypingStart, handlers.onTypingStart);
    s.on(ChatEvents.TypingStop, handlers.onTypingStop);
    s.on(ChatEvents.MessageSeen, handlers.onMessageSeen);
    s.on(ChatEvents.Error, (payload: ErrorPayload) => {
      if (__DEV__) {
        console.debug("[chat-ws] server_error", payload.code, payload.message ?? "");
      }
      handlers.onError(payload);
    });
  }

  function notReadyError(): ErrorPayload {
    return {
      code: "UNAUTHENTICATED",
      message: Copy.errors.chatNotReadyReconnectRetry,
    };
  }
  attachSocketHandlers(socket);

  return {
    connect() {
      connectRequested = true;
      if (!socket.connected) {
        socket.connect();
      }
    },
    disconnect() {
      connectRequested = false;
      socket.disconnect();
    },
    destroy() {
      connectRequested = false;
      socket.removeAllListeners();
      socket.disconnect();
    },
    isConnected() {
      return socket.connected;
    },
    clientHello(payload) {
      ready = false;
      if (socket.connected) {
        socket.emit(ChatEvents.ClientHello, payload);
        return;
      }
      queuedHello = payload;
    },
    sendMessage(payload) {
      return new Promise((resolve, reject) => {
        if (!socket.connected || !ready) {
          const errPayload = notReadyError();
          if (__DEV__) {
            console.debug(
              "[chat-ws] send_blocked_not_ready",
              socket.connected,
              ready,
              payload.chatId,
            );
          }
          handlers.onError(errPayload);
          reject(errPayload);
          return;
        }

        if (__DEV__) {
          console.debug(
            "[chat-ws] send_emit",
            payload.chatId,
            payload.bodyType ?? "plaintext",
          );
        }

        socket
          .timeout(6000)
          .emit(ChatEvents.SendMessage, payload, (err: unknown, ack: unknown) => {
            if (err) {
              if (__DEV__) {
                console.debug("[chat-ws] send_ack_timeout", payload.chatId);
              }
              const timeoutPayload: ErrorPayload = {
                code: "INTERNAL",
                message: Copy.errors.sendTimedOutReconnectRetry,
              };
              handlers.onError(timeoutPayload);
              reject(timeoutPayload);
              return;
            }

            if (ackOk(ack)) {
              resolve(ack as SendMessageAck);
              return;
            }

            const errorPayload =
              asErrorPayload(ack) ??
              ({
                code: "INTERNAL",
                message: Copy.errors.sendFailedReconnectRetry,
              } satisfies ErrorPayload);

            if (__DEV__) {
              console.debug(
                "[chat-ws] send_ack_error",
                errorPayload.code,
                errorPayload.message ?? "",
              );
            }

            if (errorPayload.code === "CHAT_WIPED") {
              handlers.onChatWiped({ chatId: payload.chatId });
            }
            handlers.onError(errorPayload);
            reject(errorPayload);
          });
      });
    },
    deleteMessage(payload) {
      return new Promise((resolve, reject) => {
        if (!socket.connected || !ready) {
          reject(notReadyError());
          return;
        }

        socket
          .timeout(6000)
          .emit(ChatEvents.DeleteMessage, payload, (err: unknown, ack: unknown) => {
            if (err) {
              const timeoutPayload: ErrorPayload = {
                code: "INTERNAL",
                message: Copy.errors.deleteFailedReconnectRetry,
              };
              reject(timeoutPayload);
              return;
            }

            if (ackOk(ack)) {
              resolve(ack as DeleteMessageAck);
              return;
            }

            const errorPayload =
              asErrorPayload(ack) ??
              ({
                code: "INTERNAL",
                message: Copy.errors.deleteFailedReconnectRetry,
              } satisfies ErrorPayload);

            if (errorPayload.code === "CHAT_WIPED") {
              handlers.onChatWiped({ chatId: payload.chatId });
            }
            handlers.onError(errorPayload);
            reject(errorPayload);
          });
      });
    },
    panicWipe(payload) {
      return new Promise((resolve, reject) => {
        if (!socket.connected || !ready) {
          reject(new Error("PANIC_NOT_READY"));
          return;
        }

        socket.emit(ChatEvents.PanicWipe, payload, (ack: unknown) => {
          if (ackOk(ack)) {
            resolve();
            return;
          }
          reject(new Error("PANIC_FAILED"));
        });
      });
    },
    prekeyBundlePublish(payload) {
      socket.emit(ChatEvents.PrekeyBundlePublish, payload);
    },
    prekeyBundleRequest(payload) {
      socket.emit(ChatEvents.PrekeyBundleRequest, payload);
    },
    oneTimePrekeysPublish(payload) {
      socket.emit(ChatEvents.OneTimePrekeysPublish, payload);
    },
    typingStart(payload) {
      if (socket.connected) {
        socket.emit(ChatEvents.TypingStart, payload);
      }
    },
    typingStop(payload) {
      if (socket.connected) {
        socket.emit(ChatEvents.TypingStop, payload);
      }
    },
    messageSeen(payload) {
      if (socket.connected) {
        socket.emit(ChatEvents.MessageSeen, payload);
      }
    },
    messageBurn(payload) {
      if (socket.connected) {
        socket.emit(ChatEvents.MessageBurn, payload);
      }
    },
  };
}
