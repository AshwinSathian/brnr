import type {
  ClientHelloPayload,
  DeleteEnvelope,
  DeleteMessageAck,
  DeleteMessagePayload,
  ErrorPayload,
  MessageEnvelope,
  SendMessageAck,
  SendMessagePayload,
  ServerHelloPayload,
  UUID,
} from "@brnr/contracts";
import { ChatEvents } from "@brnr/contracts";
import { io, type Socket } from "socket.io-client";
import { CONFIG } from "../config";

type Handlers = Readonly<{
  onServerHello: (payload: ServerHelloPayload) => void;
  onMessageCreated: (env: MessageEnvelope) => void;
  onMessageDeleted: (payload: DeleteEnvelope) => void;
  onError: (payload: ErrorPayload) => void;
  onChatWiped: (payload: { chatId: UUID }) => void;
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
  const a = ack as any;
  if (a.ok === true) return true;
  if (a.success === true) return true;
  if (typeof a.status === "string" && a.status.toLowerCase() === "ok")
    return true;
  return false;
}

export type ChatSocketClient = Readonly<{
  connect: () => void;
  disconnect: () => void;
  isConnected: () => boolean;
  clientHello: (payload: ClientHelloPayload) => void;
  sendMessage: (payload: SendMessagePayload) => Promise<SendMessageAck>;
  deleteMessage: (payload: DeleteMessagePayload) => Promise<DeleteMessageAck>;
  panicWipe: (payload: { chatId: UUID }) => Promise<void>;
}>;

export function createChatSocket(handlers: Handlers): ChatSocketClient {
  const socket: Socket = io(chatNamespaceUrl(), {
    autoConnect: false,
    transports: ["websocket"],
  });

  socket.on("connect", handlers.onConnect);
  socket.on("disconnect", handlers.onDisconnect);

  socket.on(ChatEvents.ServerHello, handlers.onServerHello);
  socket.on(ChatEvents.MessageCreated, handlers.onMessageCreated);
  socket.on(ChatEvents.MessageDeleted, handlers.onMessageDeleted);
  socket.on(ChatEvents.ChatWiped, handlers.onChatWiped);
  socket.on(ChatEvents.Error, handlers.onError);

  return {
    connect() {
      socket.connect();
    },
    disconnect() {
      socket.disconnect();
    },
    isConnected() {
      return socket.connected;
    },
    clientHello(payload) {
      socket.emit(ChatEvents.ClientHello, payload);
    },
    sendMessage(payload) {
      return new Promise((resolve, reject) => {
        socket.emit(ChatEvents.SendMessage, payload, (ack: unknown) => {
          if (ackOk(ack)) {
            resolve(ack as SendMessageAck);
            return;
          }
          reject(new Error("SEND_FAILED"));
        });
      });
    },
    deleteMessage(payload) {
      return new Promise((resolve, reject) => {
        socket.emit(ChatEvents.DeleteMessage, payload, (ack: unknown) => {
          if (ackOk(ack)) {
            resolve(ack as DeleteMessageAck);
            return;
          }
          reject(new Error("DELETE_FAILED"));
        });
      });
    },
    panicWipe(payload) {
      return new Promise((resolve, reject) => {
        socket.emit(ChatEvents.PanicWipe, payload, (ack: unknown) => {
          if (ackOk(ack)) {
            resolve();
            return;
          }
          reject(new Error("PANIC_FAILED"));
        });
      });
    },
  };
}
