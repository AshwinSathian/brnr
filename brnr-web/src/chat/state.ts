/**
 * What a chat tab shows, as a pure reducer (O4). ChatSession owns the side effects and
 * dispatches these actions; nothing here touches the network, storage or timers.
 * One-off happenings (rate limited, contact joined) are notices from the session, not state
 * (CQ-9).
 */
import type { ChatParticipantPayload, ChatTtlOption, MessageEnvelope, ParticipantId, SyncPayload } from "@brnr/contracts";
import { isUnsent, mergeSync, type ChatMessage } from "../lib/messageMerge";
import type { Refusal } from "../lib/refusal";
import { discardQueue } from "../lib/sendQueue";

export type { ChatMessage } from "../lib/messageMerge";

export type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";

export type Peer = Readonly<{ participantId: ParticipantId; online: boolean; state: "active" | "left" }>;

/** target messageId → sender participantId → emoji: one reaction per person (CQ-18). */
export type Reactions = ReadonlyMap<string, ReadonlyMap<string, string>>;

export type ChatState = Readonly<{
  /** "connected" only once a hello was acked ok on the current socket (P-A8). */
  status: ConnectionStatus;
  messages: ChatMessage[];
  selfId: ParticipantId | null;
  peer: Peer | null;
  peerSafetyGroups: string[] | null;
  reactions: Reactions;
  isPeerTyping: boolean;
  peerSeenMessageId: string | null;
  chatTtl: ChatTtlOption | null;
  /** Epoch ms (D6). */
  chatEndsAt: number | null;
  myNickname: string | null;
  peerNickname: string | null;
  /** Why this tab can't be in the chat; the page shows ChatRefusal. */
  refusal: Refusal | null;
  /** A refreshed BRNR is loading (CLIENT_OUTDATED). */
  outdated: boolean;
}>;

export const initialState = (): ChatState => ({
  status: "connecting",
  messages: [],
  selfId: null,
  peer: null,
  peerSafetyGroups: null,
  reactions: new Map(),
  isPeerTyping: false,
  peerSeenMessageId: null,
  chatTtl: null,
  chatEndsAt: null,
  myNickname: null,
  peerNickname: null,
  refusal: null,
  outdated: false,
});

export type Action =
  | Readonly<{ t: "status"; status: ConnectionStatus }>
  | Readonly<{ t: "self"; selfId: ParticipantId }>
  /** A hello ack: roster, timers and the sync merged into what the tab shows (P-A5). */
  | Readonly<{
      t: "synced";
      peer: ChatParticipantPayload | null;
      self: ChatParticipantPayload;
      chatTtl: ChatTtlOption;
      chatEndsAt: number;
      sync: Pick<SyncPayload, "ids" | "messages">;
      plaintextOf: (env: MessageEnvelope) => string | null;
    }>
  /** Our new message, unsent. */
  | Readonly<{ t: "add"; msg: ChatMessage }>
  /** Changes our unsent message with this clientMessageId. */
  | Readonly<{ t: "patch"; cmid: string; patch: Partial<ChatMessage> }>
  /** A decrypted (or undecryptable) incoming message: added, or merged into its row. */
  | Readonly<{ t: "upsert"; msg: ChatMessage; existingOnly?: boolean }>
  | Readonly<{ t: "remove"; messageId: string }>
  /** The server deleted or burned it; our view-once message stays as "Burned" (D13). */
  | Readonly<{ t: "deleted"; messageId: string }>
  /** Server-time now: delivered messages past expiresAt go (D6). */
  | Readonly<{ t: "expire"; serverNow: number }>
  | Readonly<{ t: "joined"; participant: ChatParticipantPayload }>
  | Readonly<{ t: "presence"; participantId: ParticipantId; online: boolean }>
  | Readonly<{ t: "left"; participantId: ParticipantId }>
  | Readonly<{ t: "typing"; on: boolean }>
  | Readonly<{ t: "seen"; messageId: string }>
  | Readonly<{ t: "nickname"; participantId: ParticipantId; nickname: string }>
  /** `emoji: null` removes the sender's reaction (a failed send rolling back). */
  | Readonly<{ t: "reaction"; target: string; sender: ParticipantId; emoji: string | null }>
  | Readonly<{ t: "safety"; groups: string[] | null }>
  /** Our unsent messages with these clientMessageIds go back to the queue. */
  | Readonly<{ t: "requeue"; cmids: ReadonlyArray<string> }>
  /** The tab leaves the chat. `clear` drops every message (ended, wiped); identity discards the queue. */
  | Readonly<{ t: "end"; refusal: Refusal | null; clear?: boolean }>
  | Readonly<{ t: "outdated" }>;

const peerOf = (p: ChatParticipantPayload): Peer => ({ participantId: p.participantId, online: p.online, state: p.state });

export function reduce(s: ChatState, a: Action): ChatState {
  switch (a.t) {
    case "status":
      return { ...s, status: a.status, ...(a.status === "connected" ? {} : { isPeerTyping: false }) };
    case "self":
      return { ...s, selfId: a.selfId };
    case "synced":
      return {
        ...s,
        status: "connected",
        chatTtl: a.chatTtl,
        chatEndsAt: a.chatEndsAt,
        peer: a.peer ? peerOf(a.peer) : null,
        myNickname: a.self.nickname ?? null,
        peerNickname: a.peer?.nickname ?? null,
        messages: s.selfId ? mergeSync(s.messages, a.sync, s.selfId, a.plaintextOf) : s.messages,
      };
    case "add":
      return { ...s, messages: [...s.messages, a.msg] };
    case "patch":
      return {
        ...s,
        messages: s.messages.map((m) => (m.clientMessageId === a.cmid && isUnsent(m) ? { ...m, ...a.patch } : m)),
      };
    case "upsert": {
      const i = s.messages.findIndex((m) => m.messageId === a.msg.messageId && m.senderDeviceId === a.msg.senderDeviceId);
      if (i < 0) return a.existingOnly ? s : { ...s, messages: [...s.messages, a.msg] };
      const prev = s.messages[i];
      const plaintext = a.msg.plaintext ?? prev.plaintext;
      const messages = [...s.messages];
      messages[i] = {
        ...prev,
        ...a.msg,
        plaintext,
        unreadable: plaintext === null ? (a.msg.unreadable ?? prev.unreadable) : undefined,
        // Each decrypt attempt says for itself whether it will be tried again.
        retrying: plaintext === null ? a.msg.retrying : undefined,
      };
      return { ...s, messages };
    }
    case "remove":
      return { ...s, messages: s.messages.filter((m) => m.messageId !== a.messageId) };
    case "deleted":
      return {
        ...s,
        messages: s.messages.flatMap((m) =>
          m.messageId !== a.messageId
            ? [m]
            : m.senderDeviceId === s.selfId && m.burnAfterReading
              ? [{ ...m, burned: true }]
              : [],
        ),
      };
    case "expire": {
      const messages = s.messages.filter((m) => isUnsent(m) || !m.expiresAt || Date.parse(m.expiresAt) > a.serverNow);
      return messages.length === s.messages.length ? s : { ...s, messages };
    }
    case "joined":
      return { ...s, peer: { ...peerOf(a.participant), online: true }, peerNickname: a.participant.nickname ?? null };
    case "presence":
      if (s.peer?.participantId !== a.participantId) return s;
      return { ...s, peer: { ...s.peer, online: a.online }, ...(a.online ? {} : { isPeerTyping: false }) };
    case "left":
      if (s.peer?.participantId !== a.participantId) return s;
      return { ...s, peer: { ...s.peer, online: false, state: "left" }, isPeerTyping: false };
    case "typing":
      return s.isPeerTyping === a.on ? s : { ...s, isPeerTyping: a.on };
    case "seen":
      return { ...s, peerSeenMessageId: a.messageId };
    case "nickname":
      if (a.participantId === s.selfId) return { ...s, myNickname: a.nickname || null };
      if (a.participantId === s.peer?.participantId) return { ...s, peerNickname: a.nickname || null };
      return s;
    case "reaction": {
      const reactions = new Map(s.reactions);
      const bySender = new Map(reactions.get(a.target));
      if (a.emoji === null) bySender.delete(a.sender);
      else bySender.set(a.sender, a.emoji);
      if (bySender.size === 0) reactions.delete(a.target);
      else reactions.set(a.target, bySender);
      return { ...s, reactions };
    }
    case "safety":
      return { ...s, peerSafetyGroups: a.groups };
    case "requeue": {
      const ids = new Set(a.cmids);
      return {
        ...s,
        messages: s.messages.map((m) =>
          m.clientMessageId && ids.has(m.clientMessageId) && isUnsent(m)
            ? { ...m, pending: false, sendFailed: false, failReason: undefined, queued: true }
            : m,
        ),
      };
    }
    case "end":
      return {
        ...s,
        status: "disconnected",
        isPeerTyping: false,
        refusal: a.refusal ?? s.refusal,
        messages: a.clear ? [] : a.refusal?.kind === "identity" ? discardQueue(s.messages) : s.messages,
      };
    case "outdated":
      return { ...s, outdated: true, status: "disconnected" };
  }
}

// ── Selectors ────────────────────────────────────────────────────────────────

/** Connected, and no one has claimed the other seat yet. */
export const isWaiting = (s: ChatState) => s.status === "connected" && !s.peer;

/** Messages that live only in this tab until they're sent: queued, or in flight. */
export const hasQueue = (s: ChatState) => s.messages.some((m) => m.queued || m.pending);

/** One chip per person who reacted, oldest first. */
export function reactionsFor(s: ChatState, messageId: string): string[] {
  const m = s.reactions.get(messageId);
  return m ? [...m.values()] : [];
}
