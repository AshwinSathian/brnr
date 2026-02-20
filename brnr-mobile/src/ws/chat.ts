import type {
  ChatId,
  ClientHelloPayload,
  DeleteEnvelope,
  DeleteMessageAck,
  DeleteMessagePayload,
  ErrorPayload,
  MessageEnvelope,
  PrekeyBundlePublishPayloadV2,
  PrekeyBundleRequestPayloadV2,
  PrekeyBundleResponsePayloadV2,
  SendMessageAck,
  SendMessagePayload,
  ServerHelloPayload,
} from "@brnr/contracts";
import { ChatEvents } from "@brnr/contracts";
import { io, type Socket } from "socket.io-client";
import { CONFIG } from "../config";

type Handlers = Readonly<{
  onServerHello: (payload: ServerHelloPayload) => void;
  onMessageCreated: (env: MessageEnvelope) => void;
  onMessageDeleted: (payload: DeleteEnvelope) => void;
  onError: (payload: ErrorPayload) => void;
  onChatWiped: (payload: { chatId: ChatId }) => void;
  onPrekeyBundleRequest: (payload: PrekeyBundleRequestPayloadV2) => void;
  onPrekeyBundleResponse: (payload: PrekeyBundleResponsePayloadV2) => void;
  onConnect: () => void;
  onDisconnect: () => void;
}>;

function chatNamespaceUrl(): string {
  const base = CONFIG.WS_BASE_URL.replace(/\/+$/, "");
  return `${base}/chat`;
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
          : "Send failed. Check connection and retry.";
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
  prekeyBundleRequest: (payload: PrekeyBundleRequestPayloadV2) => void;
}>;

export function createChatSocket(handlers: Handlers): ChatSocketClient {
  const socket: Socket = io(chatNamespaceUrl(), {
    autoConnect: false,
    transports: ["websocket"],
  });

  let queuedHello: ClientHelloPayload | null = null;
  let ready = false;

  function notReadyError(): ErrorPayload {
    return {
      code: "UNAUTHENTICATED",
      message: "Chat is not ready yet. Reconnect and retry.",
    };
  }

  socket.on("connect", () => {
    ready = false;
    if (queuedHello) {
      socket.emit(ChatEvents.ClientHello, queuedHello);
      queuedHello = null;
    }
    handlers.onConnect();
  });
  socket.on("disconnect", () => {
    ready = false;
    handlers.onDisconnect();
  });

  socket.on(ChatEvents.ServerHello, (payload: ServerHelloPayload) => {
    ready = true;
    handlers.onServerHello(payload);
  });
  socket.on(ChatEvents.MessageCreated, handlers.onMessageCreated);
  socket.on(ChatEvents.MessageDeleted, handlers.onMessageDeleted);
  socket.on(ChatEvents.ChatWiped, handlers.onChatWiped);
  socket.on(ChatEvents.PrekeyBundleRequest, handlers.onPrekeyBundleRequest);
  socket.on(ChatEvents.PrekeyBundleResponse, handlers.onPrekeyBundleResponse);
  socket.on(ChatEvents.Error, (payload: ErrorPayload) => {
    if (__DEV__) {
      console.debug("[chat-ws] server_error", payload.code, payload.message ?? "");
    }
    handlers.onError(payload);
  });

  return {
    connect() {
      if (!socket.connected) {
        socket.connect();
      }
    },
    disconnect() {
      socket.disconnect();
    },
    destroy() {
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
                message: "Send timed out. Reconnect and retry.",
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
                message: "Send failed. Reconnect and retry.",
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

        socket.emit(ChatEvents.DeleteMessage, payload, (ack: unknown) => {
          if (ackOk(ack)) {
            resolve(ack as DeleteMessageAck);
            return;
          }

          const errorPayload =
            asErrorPayload(ack) ??
            ({
              code: "INTERNAL",
              message: "Delete failed. Reconnect and retry.",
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
  };
}
