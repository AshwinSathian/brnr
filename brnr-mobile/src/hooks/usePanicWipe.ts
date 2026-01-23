import { useCallback } from "react";
import { sessionStore } from "../state/session";
import type { ChatSocketClient } from "../ws/chat";

type Params = Readonly<{
  socketRef: { current: ChatSocketClient | null };
  onAfterWipe?: () => void;
}>;

export function usePanicWipe(params: Params): () => void {
  return useCallback(() => {
    try {
      params.socketRef.current?.disconnect();
    } catch {
      // ignore
    } finally {
      params.socketRef.current = null;
    }

    sessionStore.resetEphemeral();
    params.onAfterWipe?.();
  }, [params]);
}
