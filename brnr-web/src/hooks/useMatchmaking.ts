import type {
  ChatId,
  ParticipantId,
  RandomMatchFoundPayload,
  RandomQueueErrorPayload,
  RandomQueueJoinedPayload,
  SetRandomAvailabilityPayload,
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
    const identity = getOrCreateIdentity();

    const socket = io(WS_BASE, {
      path: "/socket.io",
      transports: ["websocket"],
      auth: { token },
      reconnection: true,
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      // Set availability to true on connect
      const setAvail: SetRandomAvailabilityPayload = { available: true };
      socket.emit(MatchmakingEvents.SetRandomAvailability, setAvail);
    });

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

    void identity;

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [onMatch]);

  const joinQueue = useCallback((): void => {
    const socket = socketRef.current;
    if (!socket?.connected) return;
    setPhase({ kind: "joining" });
    socket.emit(MatchmakingEvents.JoinRandomQueue, {});
  }, []);

  const leaveQueue = useCallback((): void => {
    const socket = socketRef.current;
    if (!socket?.connected) return;
    socket.emit(MatchmakingEvents.LeaveRandomQueue, {});
    setPhase({ kind: "idle" });
  }, []);

  return { phase, joinQueue, leaveQueue };
}
