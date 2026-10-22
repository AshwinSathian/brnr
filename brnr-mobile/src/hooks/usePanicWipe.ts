import * as SecureStore from "expo-secure-store";
import { useCallback } from "react";
import { forgetChat } from "../crypto/e2ee";
import { forgetChatParticipantId } from "../crypto/e2ee/participant";
import { SECURESTORE_KEYS, sessionStore } from "../state/session";
import type { ChatSocketClient } from "../ws/chat";

type Params = Readonly<{
  socketRef: { current: ChatSocketClient | null };
  onAfterWipe?: () => void;
}>;

export function usePanicWipe(params: Params): () => void {
  return useCallback(() => {
    const { chatId, deviceId } = sessionStore.getSnapshot();
    sessionStore.resetEphemeral();

    void (async () => {
      if (chatId) {
        try {
          await params.socketRef.current?.panicWipe({ chatId });
        } catch {
          // ignore
        }

        // Delete path (SPEC §8.5): flush pending lists, then delete sessions, tracker and pin.
        try {
          if (deviceId) await forgetChat(deviceId, chatId);
          await forgetChatParticipantId(chatId);
        } catch {
          // ignore
        }
      }

      try {
        params.socketRef.current?.destroy();
      } catch {
        // ignore
      } finally {
        params.socketRef.current = null;
      }

      try {
        await SecureStore.deleteItemAsync(SECURESTORE_KEYS.deviceId);
      } catch {
        // ignore
      }

      try {
        await SecureStore.deleteItemAsync(SECURESTORE_KEYS.wakeToken);
      } catch {
        // ignore
      }

      // Ensure no message bodies remain cached even if something re-renders.
      sessionStore.clearMessageContentCaches();
    })();

    params.onAfterWipe?.();
  }, [params]);
}
