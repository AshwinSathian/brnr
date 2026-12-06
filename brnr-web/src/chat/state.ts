/**
 * What a chat tab shows, as a pure reducer (O4). ChatSession owns the side effects and
 * dispatches these actions; nothing here touches the network, storage or timers.
 * One-off happenings (rate limited, contact joined) are notices from the session, not state
 * (CQ-9).
 */
import type { ChatParticipantPayload, ChatTtlOption, MessageEnvelope, ParticipantId, SyncPayload } from "@brnr/contracts";
import type { KeyStatus } from "../crypto/e2ee";
import type { InviteSecret } from "../lib/chatCode";
import { isUnsent, mergeSync, sameMessage, type ChatMessage } from "../lib/messageMerge";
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
  /**
   * The creator's invite for the link's fragment, once the server holds its bundle (SPEC §16 item 4).
   * Memory only: never history state, storage or the server.
   */
  invite: InviteSecret | null;
  /** Where the chat's one session stands, from the session's last check; null before it. */
  keys: KeyStatus | null;
  /**
   * They're here but the session never formed: 60 s with the contact present and no ready
   * session (a damaged link, or a frame that never arrived). A notice, not an end: it goes
   * when the session becomes ready.
   */
  stuck: boolean;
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
  /**
   * The moment the other seat filled, shown as a row in the log (L3). It sits after the
   * message keyed `after` (log order, not clocks: queued sends get server times later), or
   * first when null. `sent` counts our messages that go to them; `by` is who arrived.
   */
  joined: Readonly<{ after: string | null; sent: number; by: "contact" | "you" }> | null;
  /**
   * Things that happened in the chat, as lines in the log anchored like the joined row: they
   * left, or this person verified the safety number. Held only in this tab.
   */
  events: ReadonlyArray<LogEvent>;
  /** The person marked the safety numbers as matching (L4); cleared by a key change. */
  verified: boolean;
  /** Our deletes for both waiting out their 5 s Undo (O6): hidden here, not yet sent. */
  held: ReadonlySet<string>;
  /** Received view-once messages the person chose to reveal; each burns 2 s later (A11Y-13). */
  revealed: ReadonlySet<string>;
}>;

export type LogEvent = Readonly<{ kind: "left" | "verified"; after: string | null; at: number }>;

export const initialState = (): ChatState => ({
  status: "connecting",
  messages: [],
  selfId: null,
  peer: null,
  peerSafetyGroups: null,
  invite: null,
  keys: null,
  stuck: false,
  reactions: new Map(),
  isPeerTyping: false,
  peerSeenMessageId: null,
  chatTtl: null,
  chatEndsAt: null,
  myNickname: null,
  peerNickname: null,
  refusal: null,
  outdated: false,
  joined: null,
  events: [],
  verified: false,
  held: new Set(),
  revealed: new Set(),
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
  /** The server deleted or burned it; our view-once message stays as a text-free "Burned" line (D13). */
  | Readonly<{ t: "deleted"; messageId: string }>
  /** We burned a received view-once message: a text-free tombstone keeps its place. */
  | Readonly<{ t: "burnt"; messageId: string }>
  /** Server-time now: delivered messages past expiresAt go (D6). */
  | Readonly<{ t: "expire"; serverNow: number }>
  | Readonly<{ t: "joined"; participant: ChatParticipantPayload }>
  /** Our claim found the creator there: the joiner's side of the joined moment. */
  | Readonly<{ t: "arrived" }>
  | Readonly<{ t: "presence"; participantId: ParticipantId; online: boolean }>
  | Readonly<{ t: "left"; participantId: ParticipantId }>
  | Readonly<{ t: "typing"; on: boolean }>
  | Readonly<{ t: "seen"; messageId: string }>
  | Readonly<{ t: "nickname"; participantId: ParticipantId; nickname: string }>
  /** `emoji: null` removes the sender's reaction (a failed send rolling back). */
  | Readonly<{ t: "reaction"; target: string; sender: ParticipantId; emoji: string | null }>
  | Readonly<{ t: "safety"; groups: string[] | null }>
  /** The creator's bundle is published: the link can show. */
  | Readonly<{ t: "invite"; invite: InviteSecret }>
  | Readonly<{ t: "keys"; keys: KeyStatus }>
  /** The connect clock ran out (connectClockRuns). */
  | Readonly<{ t: "stuck" }>
  /** Our unsent messages with these clientMessageIds go back to the queue. */
  | Readonly<{ t: "requeue"; cmids: ReadonlyArray<string> }>
  /** The tab leaves the chat. `clear` drops every message (ended, wiped); a lost session discards the queue. */
  | Readonly<{ t: "end"; refusal: Refusal | null; clear?: boolean }>
  | Readonly<{ t: "outdated" }>
  /** `now`: the person just marked it (a line in the log), not a restore on load. */
  | Readonly<{ t: "verified"; on: boolean; now?: boolean }>
  /** A delete for both starts (on) or ends (off) its Undo window. */
  | Readonly<{ t: "hold"; messageId: string; on: boolean }>
  /** "Clear this screen" (D11): every message here goes; the seat stays. */
  | Readonly<{ t: "clear" }>
  | Readonly<{ t: "reveal"; messageId: string }>;

/** A message's key that survives its send: our cmid, else the server id. */
export const messageKey = (m: Pick<ChatMessage, "clientMessageId" | "messageId">) => m.clientMessageId ?? m.messageId;
const lastKey = (ms: ReadonlyArray<ChatMessage>) => {
  const last = ms.at(-1);
  return last ? messageKey(last) : null;
};

/** Fewer messages; the joined row's and the events' anchors move to the nearest earlier one that's left. */
function withMessages(s: ChatState, messages: ChatMessage[]): ChatState {
  const kept = new Set(messages.map(messageKey));
  const anchor = (after: string | null): string | null => {
    if (after === null || kept.has(after)) return after;
    const i = s.messages.findIndex((m) => messageKey(m) === after);
    for (const m of s.messages.slice(0, Math.max(i, 0)).reverse()) if (kept.has(messageKey(m))) return messageKey(m);
    return null;
  };
  const j = s.joined;
  const joined = j && anchor(j.after) !== j.after ? { ...j, after: anchor(j.after) } : j;
  const events = s.events.some((e) => anchor(e.after) !== e.after) ? s.events.map((e) => ({ ...e, after: anchor(e.after) })) : s.events;
  return { ...s, messages, joined, events };
}
const withEvent = (s: ChatState, kind: LogEvent["kind"]): ChatState["events"] => [...s.events, { kind, after: lastKey(s.messages), at: Date.now() }];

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
        // Nicknames come only over E2EE (the "nickname" action); the roster's are the server's word.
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
      const prev = s.messages[i];
      if (!prev) return a.existingOnly ? s : { ...s, messages: [...s.messages, a.msg] };
      // Known text stays only for the same ciphertext (C1); a new body shows what its decrypt gave.
      const plaintext = a.msg.plaintext ?? (sameMessage(prev, a.msg, s.selfId) ? prev.plaintext : null);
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
      return withMessages(s, s.messages.filter((m) => m.messageId !== a.messageId));
    case "deleted":
      return withMessages(
        s,
        s.messages.flatMap((m) =>
          m.messageId !== a.messageId
            ? [m]
            : m.burned
              ? [m] // our own burn's echo: the tombstone stays
              : m.senderDeviceId === s.selfId && m.burnAfterReading
                ? [{ ...m, burned: true, plaintext: "" }]
                : [],
        ),
      );
    case "burnt":
      return {
        ...s,
        messages: s.messages.map((m) => (m.messageId === a.messageId && m.burnAfterReading && m.senderDeviceId !== s.selfId ? { ...m, burned: true, plaintext: "" } : m)),
      };
    case "expire": {
      const messages = s.messages.filter((m) => isUnsent(m) || !m.expiresAt || Date.parse(m.expiresAt) > a.serverNow);
      return messages.length === s.messages.length ? s : withMessages(s, messages);
    }
    case "joined":
      return {
        ...s,
        peer: { ...peerOf(a.participant), online: true },
        joined: s.joined ?? {
          after: lastKey(s.messages),
          sent: s.messages.filter((m) => m.senderDeviceId === s.selfId && !m.sendFailed).length,
          by: "contact",
        },
      };
    case "arrived":
      return s.joined ? s : { ...s, joined: { after: lastKey(s.messages), sent: 0, by: "you" } };
    case "presence":
      if (s.peer?.participantId !== a.participantId) return s;
      return { ...s, peer: { ...s.peer, online: a.online }, ...(a.online ? {} : { isPeerTyping: false }) };
    case "left":
      if (s.peer?.participantId !== a.participantId) return s;
      if (s.peer.state === "left") return s;
      return { ...s, peer: { ...s.peer, online: false, state: "left" }, isPeerTyping: false, events: withEvent(s, "left") };
    case "typing":
      return s.isPeerTyping === a.on ? s : { ...s, isPeerTyping: a.on };
    case "seen": {
      // Monotonic: a late or replayed older id never takes a receipt back.
      const at = (id: string) => s.messages.findIndex((m) => m.messageId === id);
      if (s.peerSeenMessageId && at(a.messageId) < at(s.peerSeenMessageId)) return s;
      return { ...s, peerSeenMessageId: a.messageId };
    }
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
      return { ...s, peerSafetyGroups: a.groups, ...(a.groups ? {} : { verified: false }) };
    case "invite":
      return { ...s, invite: a.invite };
    case "keys":
      if (s.keys === a.keys) return s;
      return { ...s, keys: a.keys, ...(a.keys === "ready" ? { stuck: false } : {}) };
    case "stuck":
      return s.stuck || s.keys === "ready" ? s : { ...s, stuck: true };
    case "verified":
      if (s.verified === a.on) return s;
      return { ...s, verified: a.on, ...(a.on && a.now ? { events: withEvent(s, "verified") } : {}) };
    case "hold": {
      if (s.held.has(a.messageId) === a.on) return s;
      const held = new Set(s.held);
      if (a.on) held.add(a.messageId);
      else held.delete(a.messageId);
      return { ...s, held };
    }
    case "reveal":
      return s.revealed.has(a.messageId) ? s : { ...s, revealed: new Set(s.revealed).add(a.messageId) };
    case "clear":
      return { ...s, messages: [], held: new Set(), joined: s.joined && { ...s.joined, after: null }, events: s.events.map((e) => ({ ...e, after: null })) };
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
        messages: a.clear ? [] : a.refusal?.kind === "session_lost" ? discardQueue(s.messages) : s.messages,
      };
    case "outdated":
      return { ...s, outdated: true, status: "disconnected" };
  }
}

// ── Selectors ────────────────────────────────────────────────────────────────

/** Who is here and what happens next (L3), for the header, the title and the composer. */
export type RoomPhase = "waiting" | "paired" | "contactAway" | "contactLeft" | "reconnecting" | "ended";

export function roomPhase(s: ChatState): RoomPhase {
  if (s.refusal || s.outdated) return "ended";
  // Leaving is final (D2), so it holds even while our own socket is down.
  if (s.peer?.state === "left") return "contactLeft";
  if (s.status !== "connected") return "reconnecting";
  if (!s.peer) return "waiting";
  return s.peer.online ? "paired" : "contactAway";
}

/** Messages are end-to-end encrypted to them: the one session is founded and answered (or accepted). */
export const isEncrypted = (s: ChatState) => s.keys === "ready" && !!s.peerSafetyGroups;

/**
 * Whether the 60 s "couldn't connect" clock should be running: we're connected, the contact is
 * here, and the session isn't ready. Any of those breaking stops it, and it starts over from
 * zero, since every hello on either side sends the connect again.
 */
export const connectClockRuns = (s: ChatState) =>
  !s.stuck &&
  !s.refusal &&
  s.status === "connected" &&
  s.peer?.state === "active" &&
  s.peer.online &&
  (s.keys === "waiting" || s.keys === "connecting");

/** Connected, and no one has claimed the other seat yet. */
export const isWaiting = (s: ChatState) => roomPhase(s) === "waiting";

/** The tab title (L3, WQ-14): never the code; unread messages first while the tab is hidden. */
export function tabTitle(phase: RoomPhase, unread: number): string {
  if (phase === "ended") return "Chat ended · BRNR";
  if (unread > 0) return `(${unread}) BRNR`;
  switch (phase) {
    case "waiting":
      return "Waiting · BRNR";
    case "paired":
    case "contactAway":
      return "They joined · BRNR";
    case "contactLeft":
      return "They left · BRNR";
    case "reconnecting":
      return "Chat · BRNR";
  }
}

/** Messages that live only in this tab until they're sent: queued, or in flight. */
export const hasQueue = (s: ChatState) => s.messages.some((m) => m.queued || m.pending);

/** One chip per person who reacted, oldest first. */
export function reactionsFor(s: ChatState, messageId: string): string[] {
  const m = s.reactions.get(messageId);
  return m ? [...m.values()] : [];
}

type Conn = Readonly<{ offline: boolean; status: ConnectionStatus; everConnected: boolean }>;

/**
 * What the connection status region says when the connection changes (A11Y-6): only the
 * transitions, so a screen reader never hears a countdown or every retry.
 */
export function connectionNote(prev: Conn, next: Conn): string | null {
  if (!prev.offline && next.offline) return "You're offline.";
  if (prev.offline && !next.offline) return "Back online. Reconnecting to BRNR…";
  if (prev.status !== "connected" && next.status === "connected" && prev.everConnected) return "Reconnected.";
  // The server, not the device: the banner explains, this says it once.
  if (prev.status !== "error" && next.status === "error" && !next.offline) return "Can't reach BRNR. Trying again.";
  return null;
}

// ── Visible burn (L7, UX-5) ──────────────────────────────────────────────────

/**
 * How far along its life a message is (Appendix A): with f = time left ÷ lifetime,
 * f > .5 → 0, ≤ .5 → 1, ≤ .25 → 2, ≤ .1 → 3. Times are the server's.
 */
export function burnStep(expiresAt: number, lifeMs: number, serverNow: number): 0 | 1 | 2 | 3 {
  if (lifeMs <= 0) return 0;
  const f = (expiresAt - serverNow) / lifeMs;
  return f > 0.5 ? 0 : f > 0.25 ? 1 : f > 0.1 ? 2 : 3;
}

/** The header's countdown to the chat's end, to the minute. */
export function countdownLabel(msLeft: number): string {
  if (msLeft <= 0) return "Ending now";
  if (msLeft < 60_000) return "Ends in under a minute";
  const min = Math.round(msLeft / 60_000);
  if (min < 60) return `Ends in ${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `Ends in ${h} h ${m} min` : `Ends in ${h} h`;
}

const MARKS: ReadonlyArray<[number, string]> = [
  [60 * 60_000, "This chat ends in 1 hour."],
  [10 * 60_000, "This chat ends in 10 minutes."],
  [60_000, "This chat ends in 1 minute."],
];

/** What the status region says as the end nears: once at each mark, never every minute. */
export function countdownNote(prevLeft: number | null, left: number): string | null {
  if (prevLeft === null) return null;
  // The tightest mark crossed: a jump from 70 to 5 minutes says 10 minutes, not an hour.
  for (const [at, text] of [...MARKS].reverse()) if (prevLeft > at && left <= at) return text;
  return null;
}
