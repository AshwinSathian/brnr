import type { ChatId } from "@brnr/contracts";
import type { NavigateFunction } from "react-router-dom";

const CHAT_KEY = "brnr.chat";

/** Opens /chat for `chatId`. The code lives in history state and this tab's storage, never the URL (D5). */
export function openChat(navigate: NavigateFunction, chatId: ChatId, opts: { replace?: boolean } = {}): void {
  try {
    sessionStorage.setItem(CHAT_KEY, chatId);
  } catch {
    // history state still carries it
  }
  void navigate("/chat", { replace: opts.replace ?? true, state: { chatId } });
}

/** The chat this tab has open: history state first (Back/Forward), then this tab's storage (reload). */
export function currentChatId(state: unknown): ChatId | null {
  const fromState = (state as { chatId?: unknown } | null)?.chatId;
  if (typeof fromState === "string") return fromState;
  try {
    return sessionStorage.getItem(CHAT_KEY);
  } catch {
    return null;
  }
}

/**
 * The chat is gone (wiped, left, blocked, ended): this tab's storage and the current history
 * entry stop naming its code (SEC-7). Earlier history entries can't be rewritten.
 */
export function forgetOpenChat(chatId: ChatId): void {
  try {
    if (sessionStorage.getItem(CHAT_KEY) === chatId) sessionStorage.removeItem(CHAT_KEY);
  } catch {
    // storage blocked: nothing was written either
  }
  const st = history.state as { usr?: { chatId?: unknown; invite?: { code?: unknown } } } | null;
  if (st?.usr?.chatId === chatId || st?.usr?.invite?.code === chatId) history.replaceState({ ...st, usr: null }, "");
}
