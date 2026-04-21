import type { RandomMatchFoundPayload, RandomQueueErrorPayload } from "@brnr/contracts";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ensureFreshAccessToken } from "../auth/tokenManager";
import type { Screen } from "../app/types";
import { sessionStore } from "../state/session";
import { setRandomChatAvailable } from "../state/preferences";
import { setDeviceAvailability } from "../api/devices";
import { createMatchmakingSocket, type MatchmakingSocketClient } from "../ws/matchmaking";

const QUEUE_TIMEOUT_MS = 120_000;

type UseMatchmakingOptions = Readonly<{
  setScreen: React.Dispatch<React.SetStateAction<Screen>>;
  connectChatFromMatch: (payload: RandomMatchFoundPayload) => Promise<void>;
}>;

type UseMatchmakingResult = Readonly<{
  matchmakingStatus: "idle" | "queued" | "matched" | "error";
  matchmakingError: string | null;
  joinRandomQueue: () => Promise<void>;
  leaveRandomQueue: () => void;
  toggleAvailability: (available: boolean) => Promise<void>;
}>;

export function useMatchmaking({
  setScreen,
  connectChatFromMatch,
}: UseMatchmakingOptions): UseMatchmakingResult {
  const socketRef = useRef<MatchmakingSocketClient | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [mmError, setMmError] = useState<string | null>(null);
  const [snap, setSnap] = useState(() => sessionStore.getSnapshot());
  useEffect(
    () => sessionStore.subscribe(() => setSnap(sessionStore.getSnapshot())),
    [],
  );

  const clearQueueTimeout = useCallback(() => {
    if (timeoutRef.current != null) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const destroySocket = useCallback(() => {
    clearQueueTimeout();
    socketRef.current?.destroy();
    socketRef.current = null;
    sessionStore.clearMatchmakingState();
  }, [clearQueueTimeout]);

  useEffect(() => {
    return () => {
      destroySocket();
    };
  }, [destroySocket]);

  const handleMatchFound = useCallback(
    async (payload: RandomMatchFoundPayload) => {
      clearQueueTimeout();
      sessionStore.setMatchmakingStatus("matched");
      sessionStore.setPendingRandomChat(payload);
      try {
        await connectChatFromMatch(payload);
      } finally {
        destroySocket();
      }
    },
    [clearQueueTimeout, connectChatFromMatch, destroySocket],
  );

  const handleError = useCallback(
    (payload: RandomQueueErrorPayload) => {
      clearQueueTimeout();
      sessionStore.setMatchmakingStatus("error");
      setMmError(payload.message ?? payload.code);
    },
    [clearQueueTimeout],
  );

  const joinRandomQueue = useCallback(async () => {
    const snap = sessionStore.getSnapshot();
    const { deviceId, accessToken } = snap;
    if (!deviceId || !accessToken) return;

    setMmError(null);
    setScreen("matchmaking");

    // Ensure token is fresh before emitting (accessToken short-lived)
    let freshToken = accessToken;
    try {
      const result = await ensureFreshAccessToken();
      if (result.ok && result.accessToken) freshToken = result.accessToken;
    } catch {
      // use existing token as fallback
    }

    // Create socket if not already connected
    if (!socketRef.current) {
      const client = createMatchmakingSocket({
        onMatchFound: (payload) => {
          void handleMatchFound(payload);
        },
        onQueueJoined: () => {
          sessionStore.setMatchmakingStatus("queued");
          setMmError(null);

          // Start 120s timeout
          timeoutRef.current = setTimeout(() => {
            sessionStore.setMatchmakingStatus("error");
            setMmError("No one is available right now. Try again in a bit.");
            client.leaveQueue();
          }, QUEUE_TIMEOUT_MS);
        },
        onQueueLeft: () => {
          sessionStore.setMatchmakingStatus("idle");
          clearQueueTimeout();
        },
        onError: handleError,
        onConnect: () => {
          client.joinQueue({ accessToken: freshToken, deviceId });
        },
        onDisconnect: () => {
          clearQueueTimeout();
          if (sessionStore.getSnapshot().matchmakingStatus === "queued") {
            sessionStore.setMatchmakingStatus("idle");
          }
        },
      });
      socketRef.current = client;
      client.connect();
    } else {
      // Socket already connected — emit directly
      socketRef.current.joinQueue({ accessToken: freshToken, deviceId });
    }
  }, [clearQueueTimeout, handleError, handleMatchFound, setScreen]);

  const leaveRandomQueue = useCallback(() => {
    clearQueueTimeout();
    socketRef.current?.leaveQueue();
    destroySocket();
    setScreen("start");
  }, [clearQueueTimeout, destroySocket, setScreen]);

  const toggleAvailability = useCallback(
    async (available: boolean) => {
      const snap = sessionStore.getSnapshot();
      const { deviceId, accessToken } = snap;
      if (!deviceId) return;

      await setRandomChatAvailable(available);

      // Sync to backend (best-effort; not blocking UI)
      if (accessToken) {
        try {
          await setDeviceAvailability({ deviceId, available });
        } catch {
          // Non-fatal: preference persisted locally; server will sync on next register
        }
      }

      // If opting out while queued, cancel matchmaking
      if (!available) {
        socketRef.current?.leaveQueue();
        destroySocket();
      }
    },
    [destroySocket],
  );

  return {
    matchmakingStatus: snap.matchmakingStatus,
    matchmakingError: mmError,
    joinRandomQueue,
    leaveRandomQueue,
    toggleAvailability,
  };
}
