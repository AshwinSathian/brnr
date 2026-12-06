import type { MessageEnvelope, SyncPayload } from "@brnr/contracts";
import { readViewOnce } from "./viewOnce";

/** A message as the chat shows it. Unsent ones use their clientMessageId as messageId. */
export type ChatMessage = MessageEnvelope & {
  plaintext: string | null;
  /** Written before the contact joined; sends when they do (D8). */
  queued?: boolean;
  /** Sent, waiting for the server's ack. */
  pending?: boolean;
  /** Not sent: no ack, a refusal, or a discarded queue. Offers Retry and Delete. */
  sendFailed?: boolean;
  /** Why it wasn't sent, when the queue refused it (D8). */
  failReason?: "view_once" | "full";
  /** This tab can't read it: decryption failed, or our own message after a reload. */
  unreadable?: boolean;
  /** Decryption hit a storage error, not a crypto one; it is tried again (COR-3). */
  retrying?: boolean;
  /** Our view-once message that the contact opened (D13). */
  burned?: boolean;
};

export const isUnsent = (m: ChatMessage) => Boolean(m.queued || m.pending || m.sendFailed);

/**
 * Whether `prev`'s text and state belong to `env` (C1): the same sender, and the same
 * ciphertext. Our own rows keep what we sent, not the body, so for them the sender is enough.
 * A server that swaps who sent a message id, or its body, gets a new row: decrypted again or
 * unreadable, never the old text under another name.
 */
export const sameMessage = (prev: ChatMessage, env: MessageEnvelope, ownDeviceId: string | null): boolean =>
  prev.senderDeviceId === env.senderDeviceId && (prev.senderDeviceId === ownDeviceId || prev.body === env.body);

/**
 * Applies a hello's sync to what the tab shows (P-A5). The server is authoritative for
 * delivered messages: one missing from `ids` was deleted, burned or expired, and goes.
 * Unsent ones stay, unless the sync shows our own send landed (same clientMessageId).
 * Plaintext the tab already has is kept for the same message; `plaintextOf` supplies cached
 * text for new ones.
 */
export function mergeSync(
  local: ReadonlyArray<ChatMessage>,
  sync: Pick<SyncPayload, "ids" | "messages">,
  ownDeviceId: string,
  plaintextOf: (env: MessageEnvelope) => string | null = () => null,
): ChatMessage[] {
  const live = new Set(sync.ids);
  const unsentByCmid = new Map<string, ChatMessage>();
  for (const m of local) if (isUnsent(m) && m.clientMessageId) unsentByCmid.set(m.clientMessageId, m);

  const delivered = new Map<string, ChatMessage>();
  for (const m of local) if (!isUnsent(m) && live.has(m.messageId)) delivered.set(m.messageId, m);

  const landed = new Set<string>();
  for (const env of sync.messages) {
    const known = delivered.get(env.messageId);
    const prev = known && sameMessage(known, env, ownDeviceId) ? known : undefined;
    const mine = env.senderDeviceId === ownDeviceId && env.clientMessageId ? unsentByCmid.get(env.clientMessageId) : undefined;
    if (mine) landed.add(env.clientMessageId!);
    let plaintext = prev?.plaintext ?? mine?.plaintext ?? null;
    // View once read from their plaintext stays, whatever the envelope now says (C3).
    let viewOnce = Boolean(prev?.burnAfterReading || mine?.burnAfterReading);
    if (plaintext === null) {
      const cached = plaintextOf(env);
      // Their cached text is what we decrypted, so it can carry view once.
      const read = cached !== null && env.senderDeviceId !== ownDeviceId ? readViewOnce(cached) : null;
      plaintext = read ? read.text : cached;
      viewOnce ||= Boolean(read?.viewOnce);
    }
    delivered.set(env.messageId, {
      ...env,
      plaintext,
      ...(prev?.burned ? { burned: true } : {}),
      ...(viewOnce ? { burnAfterReading: true } : {}),
      // Our own text can't be decrypted again (forward secrecy); theirs gets a decrypt attempt.
      ...(plaintext === null && (env.senderDeviceId === ownDeviceId || prev?.unreadable) ? { unreadable: true } : {}),
    });
  }

  const ordered = [...delivered.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const unsent = local.filter((m) => isUnsent(m) && !(m.clientMessageId && landed.has(m.clientMessageId)));
  return [...ordered, ...unsent];
}

/**
 * Messages before the first one this tab can read collapse into one row (C10): after a
 * reload, earlier messages can't be decrypted again (forward secrecy).
 */
export function splitUnreadable(messages: ReadonlyArray<ChatMessage>): {
  hiddenCount: number;
  rest: ChatMessage[];
} {
  let i = 0;
  while (messages[i]?.unreadable) i++;
  return { hiddenCount: i, rest: messages.slice(i) };
}
