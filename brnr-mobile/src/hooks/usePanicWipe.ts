import * as SecureStore from "expo-secure-store";
import { useCallback } from "react";
import { wipeAllE2ee } from "../crypto/e2ee";
import { SECURESTORE_KEYS, sessionStore } from "../state/session";
import type { ChatSocketClient } from "../ws/chat";

type Params = Readonly<{
  socketRef: { current: ChatSocketClient | null };
  onAfterWipe?: () => void;
}>;

export function usePanicWipe(params: Params): () => void {
  return useCallback(() => {
    const { chatId } = sessionStore.getSnapshot();
    const socket = params.socketRef.current;
    params.socketRef.current = null;
    sessionStore.resetEphemeral();

    // Server side: wipe the chat, then drop the old socket. Runs alongside the local wipe.
    void (async () => {
      try {
        if (chatId) await socket?.panicWipe({ chatId });
      } catch {
        // ignore
      }
      try {
        socket?.destroy();
      } catch {
        // ignore
      }
    })();

    // Local side, finished before the app bootstraps again: the device registration goes first
    // (so bootstrap cannot reuse it), then every E2EE key, session, pin and participant id.
    void (async () => {
      for (const key of [SECURESTORE_KEYS.deviceId, SECURESTORE_KEYS.wakeToken]) {
        try {
          await SecureStore.deleteItemAsync(key);
        } catch {
          // ignore
        }
      }
      try {
        await wipeAllE2ee();
      } catch {
        // ignore: the next identity check (new deviceId) wipes again
      }
      // Ensure no message bodies remain cached even if something re-renders.
      sessionStore.clearMessageContentCaches();
      params.onAfterWipe?.();
    })();
  }, [params]);
}
