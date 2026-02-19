import { isValidChatId } from "@brnr/contracts";
import * as Clipboard from "expo-clipboard";
import React from "react";
import { AppState } from "react-native";

const CLIPBOARD_REFRESH_THROTTLE_MS = 1500;

function normalizeChatId(value: string): string {
  return value.trim().toLowerCase();
}

type UseClipboardChatIdResult = Readonly<{
  clipboardChatId: string | null;
  hasValidClipboardChatId: boolean;
  refreshClipboard: () => Promise<void>;
}>;

export function useClipboardChatId(): UseClipboardChatIdResult {
  const [clipboardChatId, setClipboardChatId] = React.useState<string | null>(null);
  const isMountedRef = React.useRef(true);
  const lastRefreshAtRef = React.useRef(0);

  const refreshClipboard = React.useCallback(async (): Promise<void> => {
    const now = Date.now();
    if (now - lastRefreshAtRef.current < CLIPBOARD_REFRESH_THROTTLE_MS) {
      return;
    }
    lastRefreshAtRef.current = now;

    try {
      const raw = await Clipboard.getStringAsync();
      const normalized = normalizeChatId(raw);
      const next = isValidChatId(normalized) ? normalized : null;
      if (isMountedRef.current) {
        setClipboardChatId(next);
      }
    } catch {
      if (isMountedRef.current) {
        setClipboardChatId(null);
      }
    }
  }, []);

  React.useEffect(() => {
    isMountedRef.current = true;
    void refreshClipboard();

    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void refreshClipboard();
      }
    });

    return () => {
      isMountedRef.current = false;
      sub.remove();
    };
  }, [refreshClipboard]);

  return {
    clipboardChatId,
    hasValidClipboardChatId: clipboardChatId !== null,
    refreshClipboard,
  };
}
