import type { MessageEnvelope, SyncPayload } from "@brnr/contracts";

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
 * Applies a hello's sync to what the tab shows (P-A5). The server is authoritative for
 * delivered messages: one missing from `ids` was deleted, burned or expired, and goes.
 * Unsent ones stay, unless the sync shows our own send landed (same clientMessageId).
 * Plaintext the tab already has is kept; `plaintextOf` supplies cached text for new ones.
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
    const prev = delivered.get(env.messageId);
    const mine = env.senderDeviceId === ownDeviceId && env.clientMessageId ? unsentByCmid.get(env.clientMessageId) : undefined;
    if (mine) landed.add(env.clientMessageId!);
    const plaintext = prev?.plaintext ?? mine?.plaintext ?? plaintextOf(env);
    delivered.set(env.messageId, {
      ...env,
      plaintext,
      ...(prev?.burned ? { burned: true } : {}),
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
  while (i < messages.length && messages[i].unreadable) i++;
  return { hiddenCount: i, rest: messages.slice(i) };
}
