import type { ChatMessage } from "./messageMerge";

/** At most this many messages wait for the contact (D8). */
export const QUEUE_CAP = 20;

/** Whether a new message may join the pre-join queue. View once never waits (D8). */
export function queueRefusal(
  messages: ReadonlyArray<ChatMessage>,
  viewOnce: boolean,
): "full" | "view_once" | null {
  if (viewOnce) return "view_once";
  return messages.filter((m) => m.queued).length >= QUEUE_CAP ? "full" : null;
}

/**
 * The queue goes only to the chat's pin (the first identity ever pinned: D9 ends the chat
 * on any change), and only while it is ok.
 */
export function canFlush(pin: { status: "ok" | "blocked" } | null): boolean {
  return pin?.status === "ok";
}

/** Sends one at a time, each waiting for its ack; stops at the first failure. */
export async function flushSerially<T>(
  items: ReadonlyArray<T>,
  send: (item: T) => Promise<boolean>,
): Promise<{ sent: T[]; failed: T | null }> {
  const sent: T[] = [];
  for (const item of items) {
    if (!(await send(item))) return { sent, failed: item };
    sent.push(item);
  }
  return { sent, failed: null };
}

/** The contact's keys changed: nothing queued may go to whoever holds them now. */
export function discardQueue(messages: ReadonlyArray<ChatMessage>): ChatMessage[] {
  return messages.map((m) => (m.queued ? { ...m, queued: false, sendFailed: true } : m));
}
