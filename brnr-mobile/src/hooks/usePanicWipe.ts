import * as SecureStore from "expo-secure-store";
import { useCallback } from "react";
import { SECURESTORE_KEYS, sessionStore } from "../state/session";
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

    // Deterministic wipe of local traces.
    // - Device id (SecureStore)
    // - Any cached plaintext for the current chat (SecureStore + in-memory)
    // Never log plaintext.
    const snap = sessionStore.getSnapshot();
    const chatId = snap.chatId;
    const messageIds = chatId ? snap.messages.map((m) => m.messageId) : [];

    // Clear in-memory session first to prevent further UI reads.
    sessionStore.resetEphemeral();

    void (async () => {
      try {
        await SecureStore.deleteItemAsync(SECURESTORE_KEYS.deviceId);
      } catch {
        // ignore
      }

      if (chatId && messageIds.length > 0) {
        try {
          await sessionStore.deletePersistedPlaintext(chatId, messageIds);
        } catch {
          // ignore
        }
      }

      sessionStore.clearPlaintextCache();
    })();

    params.onAfterWipe?.();
  }, [params]);
}
