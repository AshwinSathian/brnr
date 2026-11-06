import type { ChatId } from "@brnr/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ChatSession } from "./session";
import { hasQueue, type ChatState } from "./state";
import { exiting } from "../lib/quickExit";

/**
 * The chat tab's session (O4): one ChatSession per chat, connected while mounted. Returns the
 * state and the session, whose methods are the actions (stable, no useCallback).
 */
export function useChatSession(chatId: ChatId): readonly [ChatState, ChatSession, () => void] {
  const [session] = useState(() => new ChatSession(chatId));
  /** Bumped by takeOver(): reconnect, stealing the seat lock from the other tab. */
  const [steal, setSteal] = useState(0);
  useEffect(() => session.start({ steal: steal > 0 }), [session, steal]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);

  // A queue dies with the tab (D8), and a delete in its Undo window may not get out: ask first.
  const queued = hasQueue(state) || state.held.size > 0;
  useEffect(() => {
    if (!queued) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (!exiting) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [queued]);

  return [state, session, () => setSteal((n) => n + 1)] as const;
}
