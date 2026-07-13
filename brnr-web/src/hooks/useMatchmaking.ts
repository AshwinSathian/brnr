import type {
  ChatId,
  ParticipantId,
  RandomMatchFoundPayload,
  RandomQueueErrorPayload,
  RandomQueueJoinedPayload,
} from "@brnr/contracts";
import { MatchmakingEvents } from "@brnr/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { getAccessToken } from "../api/client";
import { getOrCreateIdentity } from "../crypto/webE2ee";

const WS_BASE =
  import.meta.env.VITE_WS_BASE_URL ??
  import.meta.env.VITE_API_BASE_URL ??
  "";

type MatchmakingPhase =
  | { kind: "idle" }
  | { kind: "joining" }
  | { kind: "waiting"; estimatedWaitMs?: number }
  | { kind: "matched"; chatId: ChatId; participantId: ParticipantId }
  | { kind: "error"; code: string; message?: string };

export function useMatchmaking(
  onMatch: (chatId: ChatId) => void,
) {
  const [phase, setPhase] = useState<MatchmakingPhase>({ kind: "idle" });
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    const token = getAccessToken();

    const socket = io(`${WS_BASE}/matchmaking`, {
      path: "/socket.io",
      transports: ["websocket"],
      auth: { token },
      reconnection: true,
    });
    socketRef.current = socket;

    socket.on(MatchmakingEvents.RandomQueueJoined, (p: RandomQueueJoinedPayload) => {
      setPhase({ kind: "waiting", estimatedWaitMs: p.estimatedWaitMs });
    });

    socket.on(MatchmakingEvents.RandomMatchFound, (p: RandomMatchFoundPayload) => {
      setPhase({ kind: "matched", chatId: p.chatId, participantId: p.participantId });
      onMatch(p.chatId);
    });

    socket.on(MatchmakingEvents.RandomQueueError, (p: RandomQueueErrorPayload) => {
      setPhase({ kind: "error", code: p.code, message: p.message });
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [onMatch]);

  const joinQueue = useCallback((): void => {
    const socket = socketRef.current;
    if (!socket?.connected) return;
    const token = getAccessToken();
    setPhase({ kind: "joining" });
    void getOrCreateIdentity().then((id) => {
      socket.emit(MatchmakingEvents.JoinRandomQueue, {
        accessToken: token ?? "",
        deviceId: id.deviceId,
      });
    });
  }, []);

  const leaveQueue = useCallback((): void => {
    const socket = socketRef.current;
    if (!socket?.connected) return;
    socket.emit(MatchmakingEvents.LeaveRandomQueue, {});
    setPhase({ kind: "idle" });
  }, []);

  return { phase, joinQueue, leaveQueue };
}
