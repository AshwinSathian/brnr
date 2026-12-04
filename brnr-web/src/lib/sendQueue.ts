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

/** The session is lost: nothing queued can be sent, so each becomes Not sent. Keys never change (D8). */
export function discardQueue(messages: ReadonlyArray<ChatMessage>): ChatMessage[] {
  return messages.map((m) => (m.queued ? { ...m, queued: false, sendFailed: true } : m));
}
