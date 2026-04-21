import type {
  RandomMatchFoundPayload,
  RandomQueueErrorPayload,
  RandomQueueJoinedPayload,
  RandomQueueLeftPayload,
} from "@brnr/contracts";
import { MatchmakingEvents } from "@brnr/contracts";
import { io, type Socket } from "socket.io-client";
import { CONFIG } from "../config";

type Handlers = Readonly<{
  onMatchFound: (payload: RandomMatchFoundPayload) => void;
  onQueueJoined: (payload: RandomQueueJoinedPayload) => void;
  onQueueLeft: (payload: RandomQueueLeftPayload) => void;
  onError: (payload: RandomQueueErrorPayload) => void;
  onConnect: () => void;
  onDisconnect: () => void;
}>;

type JoinQueueArgs = Readonly<{
  accessToken: string;
  deviceId: string;
}>;

function mmNamespaceUrl(): string {
  const base = CONFIG.WS_BASE_URL.replace(/\/+$/, "");
  return `${base}/matchmaking`;
}

export type MatchmakingSocketClient = Readonly<{
  connect: () => void;
  disconnect: () => void;
  destroy: () => void;
  isConnected: () => boolean;
  joinQueue: (args: JoinQueueArgs) => void;
  leaveQueue: () => void;
}>;

export function createMatchmakingSocket(
  handlers: Handlers,
): MatchmakingSocketClient {
  const url = mmNamespaceUrl();
  const socket: Socket = io(url, {
    autoConnect: false,
    path: "/socket.io",
    transports: ["websocket", "polling"],
    timeout: 6000,
    reconnection: false,
    forceNew: true,
  });

  socket.on("connect", () => {
    if (__DEV__) {
      console.debug("[mm-ws] connected");
    }
    handlers.onConnect();
  });

  socket.on("disconnect", () => {
    if (__DEV__) {
      console.debug("[mm-ws] disconnected");
    }
    handlers.onDisconnect();
  });

  socket.on("connect_error", (err: Error) => {
    if (__DEV__) {
      console.debug("[mm-ws] connect_error", err.message ?? "unknown");
    }
    handlers.onError({
      code: "INTERNAL",
      message: err.message ?? "Connection failed",
    });
  });

  socket.on(
    MatchmakingEvents.RandomMatchFound,
    (payload: RandomMatchFoundPayload) => {
      if (__DEV__) {
        console.debug("[mm-ws] match_found", payload.chatId, payload.role);
      }
      handlers.onMatchFound(payload);
    },
  );

  socket.on(
    MatchmakingEvents.RandomQueueJoined,
    (payload: RandomQueueJoinedPayload) => {
      if (__DEV__) {
        console.debug("[mm-ws] queue_joined", payload.estimatedWaitMs);
      }
      handlers.onQueueJoined(payload);
    },
  );

  socket.on(
    MatchmakingEvents.RandomQueueLeft,
    (payload: RandomQueueLeftPayload) => {
      if (__DEV__) {
        console.debug("[mm-ws] queue_left");
      }
      handlers.onQueueLeft(payload);
    },
  );

  socket.on(
    MatchmakingEvents.RandomQueueError,
    (payload: RandomQueueErrorPayload) => {
      if (__DEV__) {
        console.debug("[mm-ws] queue_error", payload.code, payload.message);
      }
      handlers.onError(payload);
    },
  );

  return {
    connect() {
      if (!socket.connected) socket.connect();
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
    joinQueue({ accessToken, deviceId }) {
      socket.emit(MatchmakingEvents.JoinRandomQueue, { accessToken, deviceId });
    },
    leaveQueue() {
      socket.emit(MatchmakingEvents.LeaveRandomQueue, {});
    },
  };
}
