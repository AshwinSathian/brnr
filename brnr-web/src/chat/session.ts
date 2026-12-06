/**
 * One chat tab's connection and E2EE pipeline (O4, CQ-2). Plain fields and methods instead of
 * refs and callbacks; React reads it through subscribe/getSnapshot (useChatSession).
 *
 * Owns: the room socket (socket.ts), hello/ack, the serial decrypt queue, the outbox (send,
 * flush, retry under D8), the seat's Web Lock, and the expiry timers.
 */
import {
  ChatEvents,
  CONTROL_CONNECT,
  E2EE_PROTOCOL,
  MessageBodyType,
  NICKNAME_MAX_LEN,
  sanitizeNickname,
  parseBrnrReactionBody,
  REPORT_MAX_MESSAGES,
  REPORT_MAX_PAYLOAD_BYTES,
  REPORT_NOTE_MAX_LEN,
  reportPayloadBytes,
  type ChatEndedPayload,
  type ChatId,
  type ClientHelloAck,
  type HelloOk,
  type HelloRefusal,
  type MessageEnvelope,
  type ParticipantId,
  type ReportCategory,
  type ReportDisclosureItem,
  type ReportResponseDto,
  type SendMessagePayload,
  RoomCloseCode,
} from "@brnr/contracts";
import type { MessageV3 } from "brnr-e2ee";
import { submitReport as submitReportApi } from "../api/chats";
import {
  buildDisclosures,
  creatorInvite,
  decryptIncoming,
  encryptOutgoing,
  forgetChat,
  getDeviceId,
  getSeat,
  helloDevice,
  isVerified,
  keyStatus,
  loadLocal,
  markSeatClaimed,
  markVerified as markChatVerified,
  safetyQr,
  verifySafetyScan,
  peerSafetyGroups,
  saveLocal,
  seatLockName,
  endSeat,
  type KeyStatus,
  type Nicknames,
  type SeatRecord,
} from "../crypto/e2ee";
import { isUnsent, type ChatMessage } from "../lib/messageMerge";
import { forgetOpenChat } from "../lib/openChat";
import { refusalFor, refusalForgetsChat, type Refusal } from "../lib/refusal";
import { flushSerially, queueRefusal } from "../lib/sendQueue";
import { updateAndReload } from "../lib/swUpdate";
import { readViewOnce, VIEW_ONCE_MS, viewOnceBody } from "../lib/viewOnce";
import { RoomSocket } from "./socket";
import { connectClockRuns, initialState, reduce, type Action, type ChatState } from "./state";

/** Decrypts that hit a storage error, and an unacked bundle publish, are retried on this interval. */
const RETRY_INTERVAL_MS = 60_000;
/** Delay before trying again after a hello failed or couldn't be sent. */
const RETRY_AFTER_DROP_MS = 5_000;
const HELLO_TIMEOUT_MS = 10_000;
const SEND_TIMEOUT_MS = 10_000;
const WIPE_TIMEOUT_MS = 8_000;
const TYPING_STOP_DEBOUNCE_MS = 1500;
/**
 * Typing frames in any 60 s. The room allows 12 a socket a minute and closes the socket past 24
 * (cf-backend plan, Costs); two spare cover its minute not lining up with ours.
 */
const TYPING_PER_MINUTE = 10;
/** One read receipt every 2 s at most (30 a minute): the room allows 60 and closes a socket past 120. */
const SEEN_EVERY_MS = 2_000;
/**
 * Pending burns and deletes sent after a hello and per retry tick. The room's "other" limit
 * (hello, bundle, delete, burn) is 10 a minute, and it closes a socket on the 21st.
 */
const SETTLE_BATCH = 6;
/** After a CLIENT_OUTDATED reload, don't reload again for this long (no loops). */
const OUTDATED_RELOAD_GAP_MS = 60_000;
/**
 * With the contact here this long and no session, both sides say they couldn't connect.
 * Not shorter: a creator who switches apps to send the link stays "here" with a frozen tab until
 * the browser notices its socket is gone, which can take most of a minute. A real handshake took
 * 0.2 s unthrottled, 2.8 s on fast 3G and 6.8 s on slow 3G (measured 2026-12-04).
 */
const CONNECT_GIVE_UP_MS = 60_000;
/** A remount's lock request can race the release of the run before it. */
const LOCK_RETRY_MS = 100;

/** A hidden control carrying this seat's nickname for the chat; "" clears it. */
export const nicknameControl = (nickname: string): string => JSON.stringify({ _brnrControl: "nickname", nickname });

/** The nickname a control carries, sanitized, or null when it is another control. */
function nicknameOf(control: string | undefined): string | null {
  if (!control) return null;
  const c = JSON.parse(control) as { _brnrControl?: unknown; nickname?: unknown };
  if (c._brnrControl !== "nickname" || typeof c.nickname !== "string") return null;
  return sanitizeNickname(c.nickname).slice(0, NICKNAME_MAX_LEN);
}

/** One-off happenings for the page to show (CQ-9). */
export type Notice =
  | Readonly<{ kind: "rate_limited" }>
  /** The chat holds its 500 messages (ZCOR-5). */
  | Readonly<{ kind: "chat_full" }>
  /** BRNR's storage is nearly full (ZSEC-1). */
  | Readonly<{ kind: "busy" }>
  | Readonly<{ kind: "peer_joined" }>
  | Readonly<{ kind: "unreachable" }>
  /** A delete for both past its Undo window waits for the connection to come back. */
  | Readonly<{ kind: "delete_queued" }>;

/** How long a delete for both waits for Undo before it leaves the browser (O6, UX-6). */
export const UNDO_DELETE_MS = 5_000;

export type ReportPreviewItem = Readonly<{ envelopeId: string; mine: boolean; plaintext: string; sentAt: string }>;

type Cached = { text: string; message?: MessageV3; messageKey?: Uint8Array };

/** setTimeout that survives waits past 2^31 ms (about 24.8 days) by clamping (CQ-13). */
const later = (fn: () => void, ms: number) => setTimeout(fn, Math.max(0, Math.min(ms, 2 ** 31 - 1)));

/** serverNow − Date.now(). Unclamped: a clock days off must still end chats on time; the sweep's two-local-day cap bounds a lying server. */
const skewOf = (serverNow: number) => serverNow - Date.now();

const cacheKey = (m: Pick<MessageEnvelope, "senderDeviceId" | "messageId">) => `${m.senderDeviceId}|${m.messageId}`;

/**
 * Their message as shown, from what we decrypted. View once when their plaintext says so or the
 * envelope does (C3): a server that strips the envelope's flag can't make it permanent, and an
 * older BRNR only sets the envelope's. A server that adds the flag can only burn the message,
 * which it could do anyway by deleting it.
 */
const received = (envelope: MessageEnvelope, plaintext: string): ChatMessage => {
  const { text, viewOnce } = readViewOnce(plaintext);
  return { ...envelope, plaintext: text, ...(viewOnce ? { burnAfterReading: true } : {}) };
};

/**
 * Holds the exclusive Web Lock for this chat's seat (B1), or null if another tab has it.
 * `onLost` runs if another tab steals it.
 */
function acquireSeatLock(chatId: ChatId, steal: boolean, onLost: () => void): Promise<(() => void) | null> {
  if (typeof navigator === "undefined" || !navigator.locks?.request) return Promise.resolve(() => undefined);
  return new Promise((resolve) => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    navigator.locks
      .request(seatLockName(chatId), steal ? { steal: true } : { ifAvailable: true }, async (lock) => {
        if (!lock) return resolve(null);
        resolve(release);
        await held;
      })
      .catch((err: unknown) => {
        // A steal by another tab rejects our request with AbortError.
        if (err instanceof DOMException && err.name === "AbortError") onLost();
      });
  });
}

/** CLIENT_OUTDATED: fetch the new service worker and reload once (F2). */
function reloadIntoNewVersion(): void {
  try {
    const last = Number(sessionStorage.getItem("brnr.web.outdatedAt") ?? 0);
    if (Date.now() - last < OUTDATED_RELOAD_GAP_MS) return;
    sessionStorage.setItem("brnr.web.outdatedAt", String(Date.now()));
  } catch {
    return;
  }
  updateAndReload();
}

export class ChatSession {
  private state: ChatState = initialState();
  private readonly listeners = new Set<() => void>();
  private readonly noticeListeners = new Set<(n: Notice) => void>();

  /** Bumped by every start and dispose: async work from an older run checks it and stops. */
  private gen = 0;
  private socket: RoomSocket | null = null;
  /** A hello was acked ok on the current socket: only then may anything else be emitted. */
  private ready = false;
  /** Refused, ended or moved: nothing reconnects. */
  private stopped = false;
  private seat: SeatRecord | null = null;
  /** Our first claim hasn't been seen through a hello ack yet (the joiner's row, L3). */
  private claimPending = false;
  /** The last hello ack had no contact: one in the next means they joined while we were away. */
  private syncedWithoutPeer = false;
  private selfId: ParticipantId | null = null;
  /** Where the chat's one session stands, from the last check (refreshKeys). */
  private keys: KeyStatus | null = null;
  /** The keys check in flight, shared by everyone who asks meanwhile. */
  private keysCheck: Promise<void> | null = null;
  /** Someone asked during the check in flight: it reads once more. */
  private keysAgain = false;
  /** serverNow − Date.now() from the last ack, for expiry timers. */
  private skew = 0;
  private releaseLock: (() => void) | null = null;
  private cleanups: Array<() => void> = [];
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  private reviveTimer: ReturnType<typeof setTimeout> | null = null;
  /** The "couldn't connect" clock (connectClockRuns). */
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private typing = false;
  private typingTimer: ReturnType<typeof setTimeout> | null = null;
  /** When each typing frame of the last minute went. */
  private typingSent: number[] = [];
  /** A start reached the room and neither its stop nor a message has followed: they see us typing. */
  private typingOpen = false;

  /** Decrypted text and its disclosure material, in memory only, keyed sender|messageId. */
  private plaintext = new Map<string, Cached>();
  /** E2EE envelopes to decrypt again: a decrypt that hit a storage error. */
  private pendingDecrypt = new Map<string, MessageEnvelope>();
  /** Incoming envelopes are decrypted one at a time, in arrival order. */
  private decryptChain: Promise<unknown> = Promise.resolve();
  private flushing = false;
  private flushAgain = false;
  /** Room events that arrive before the hello ack; applied after its sync (P-A5 race). */
  private early: Array<() => void> = [];
  /** Never shown again after a resync (COR-10): kept in the chat's database. */
  private hidden = new Set<string>();
  /** View-once messages we burned that the server hasn't confirmed (COR-9). */
  private burns = new Set<string>();
  /**
   * Hidden controls not yet acked (COR-4), each with the cmid every resend reuses (COR-7 dedupe).
   * Each send is a fresh encrypt: a joiner still pending attaches the founding again by itself.
   */
  private controls: Array<{ cmid: string; text: string }> = [];
  /** The joiner's connect was stored by the server in this run: later hellos don't queue another. */
  private connectSent = false;
  private flushingControls = false;
  /** Our messages deleted while their send was in flight: deleted for both once acked (COR-7). */
  private deleteOnAck = new Set<string>();
  /** cmid → its latest send attempt, so a stale attempt's result can't overwrite a newer one. */
  private attempts = new Map<string, number>();
  private heldTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Revealed view-once messages counting down (D13): here, not in a component, so no render restarts them (CQ-1). */
  private viewOnceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Deletes for both past their Undo window that the server hasn't acked (kept like burns). */
  private deletes = new Set<string>();
  /** The notice the current run of failed hellos already showed. */
  private helloNotice: Notice["kind"] | null = null;
  /** Between this chat's tabs: "Use it here" hands the unsent messages over (ZCOR-2). In memory only. */
  private channel: BroadcastChannel | null = null;
  /** Read receipts mean "seen through": the last one sent, the newest waiting, and its timer. */
  private seenSent: string | null = null;
  private seenPending: string | null = null;
  private seenTimer: ReturnType<typeof setTimeout> | null = null;
  /** A hello sent a batch of burns and deletes since the last retry tick, so that tick skips its own. */
  private helloSettled = false;
  /** Both nicknames, as last set or received; kept in the chat's database. */
  private nicknames: Nicknames = {};

  constructor(readonly chatId: ChatId) {}

  // ── Store ──────────────────────────────────────────────────────────────────

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): ChatState => this.state;

  onNotice(fn: (n: Notice) => void): () => void {
    this.noticeListeners.add(fn);
    return () => this.noticeListeners.delete(fn);
  }

  private notice(n: Notice): void {
    for (const fn of this.noticeListeners) fn(n);
  }

  private dispatch(a: Action): void {
    const prev = this.state;
    this.state = reduce(prev, a);
    if (this.state === prev) return;
    if (this.state.messages !== prev.messages) this.scheduleExpiry();
    this.watchConnect();
    for (const fn of this.listeners) fn();
  }

  /** Starts or stops the "couldn't connect" clock as the state changes; a stop starts over. */
  private watchConnect(): void {
    const runs = connectClockRuns(this.state);
    if (runs && !this.connectTimer)
      this.connectTimer = setTimeout(() => {
        this.connectTimer = null;
        this.dispatch({ t: "stuck" });
      }, CONNECT_GIVE_UP_MS);
    else if (!runs && this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  /** Connects. Returns the dispose function (an effect's cleanup). `steal` takes the seat from another tab. */
  start(opts: { steal?: boolean } = {}): () => void {
    const gen = ++this.gen;
    this.reset();
    this.dispatch({ t: "status", status: "connecting" });
    // ponytail: only a tab that steals adopts, so a third tab can't swallow the handover; without
    // BroadcastChannel the unsent messages stay in the old tab.
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(seatLockName(this.chatId));
    this.channel = channel;
    if (opts.steal)
      channel?.addEventListener("message", (e: MessageEvent<ChatMessage[]>) => {
        if (this.alive(gen)) this.adopt(e.data);
      });
    void this.boot(gen, Boolean(opts.steal)).catch((err: unknown) => {
      if (gen === this.gen) this.bootFailed(err);
    });

    // The socket backs off up to 30 s; coming back online or to the tab retries now.
    const wake = () => {
      if (gen !== this.gen || this.stopped || !this.socket || this.socket.connected) return;
      if (document.visibilityState === "hidden") return;
      this.socket.retryNow();
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    // Closing or reloading the tab doesn't undo a delete (O6): send what's held while the socket is up.
    const pagehide = () => {
      void this.flushHeld();
      this.flushReveals();
    };
    window.addEventListener("pagehide", pagehide);
    const retryTimer = setInterval(() => {
      if (!this.ready) return;
      this.retryPending();
      // Not on the first tick after a hello's batch, which the room counts against the same limit.
      if (this.helloSettled) this.helloSettled = false;
      else this.settlePending();
      // One failed check (IndexedDB) can't leave the keys stuck short of ready.
      if (this.keys !== "ready") void this.refreshKeys().catch(() => undefined);
      if (this.seat?.creator && !this.state.invite && !this.state.joined) void this.publishBundle().catch(() => undefined);
    }, RETRY_INTERVAL_MS);
    this.cleanups.push(() => {
      channel?.close();
      window.removeEventListener("online", wake);
      window.removeEventListener("pagehide", pagehide);
      document.removeEventListener("visibilitychange", wake);
      clearInterval(retryTimer);
    });
    return () => this.dispose();
  }

  dispose(): void {
    // Leaving the page doesn't undo a delete or a reveal: send what's held now.
    void this.flushHeld();
    this.flushReveals();
    this.gen++;
    this.ready = false;
    this.socket?.disconnect();
    this.socket = null;
    this.releaseLock?.();
    this.releaseLock = null;
    for (const c of this.cleanups.splice(0)) c();
    for (const t of [this.expiryTimer, this.endTimer, this.typingTimer, this.reviveTimer, this.connectTimer, this.seenTimer]) if (t) clearTimeout(t);
    for (const t of this.viewOnceTimers.values()) clearTimeout(t);
    this.viewOnceTimers.clear();
    this.expiryTimer = this.endTimer = this.typingTimer = this.reviveTimer = this.connectTimer = this.seenTimer = null;
  }

  private reset(): void {
    this.state = initialState();
    this.ready = false;
    this.stopped = false;
    this.seat = null;
    this.claimPending = false;
    this.syncedWithoutPeer = false;
    this.selfId = null;
    this.keys = null;
    this.keysCheck = null;
    this.keysAgain = false;
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = null;
    this.plaintext = new Map();
    this.pendingDecrypt = new Map();
    this.early = [];
    this.hidden = new Set();
    this.burns = new Set();
    this.controls = [];
    this.connectSent = false;
    this.flushingControls = false;
    this.helloNotice = null;
    this.nicknames = {};
    this.seenSent = this.seenPending = null;
    this.helloSettled = false;
    this.flushing = false;
    this.flushAgain = false;
    this.typing = false;
    this.deleteOnAck = new Set();
    for (const t of this.heldTimers.values()) clearTimeout(t);
    this.heldTimers = new Map();
    this.deletes = new Set();
    for (const t of this.viewOnceTimers.values()) clearTimeout(t);
    this.viewOnceTimers = new Map();
    this.attempts = new Map();
  }

  private alive(gen: number): boolean {
    return gen === this.gen && !this.stopped;
  }

  /** Ends the chat in this tab: no reconnect, the lock goes so another tab can show why. */
  private stop(refusal: Refusal | null, opts: { clear?: boolean } = {}): void {
    // A clearing stop (ended, wiped, left) deletes everything anyway. Any other (moved, other
    // tab, a refusal) keeps a held delete for the next session to send, never silently drops it.
    for (const [id, t] of this.heldTimers) {
      clearTimeout(t);
      if (!opts.clear) {
        this.deletes.add(id);
        this.hidden.add(id);
        this.dispatch({ t: "remove", messageId: id });
      }
      this.dispatch({ t: "hold", messageId: id, on: false });
    }
    if (this.heldTimers.size && !opts.clear) this.persistLocal();
    this.heldTimers.clear();
    // A clearing stop forgets the chat: nothing to burn. Any other burns what was revealed.
    if (opts.clear) {
      for (const t of this.viewOnceTimers.values()) clearTimeout(t);
      this.viewOnceTimers.clear();
    } else this.flushReveals();
    if (refusal?.kind === "moved") this.handOver();
    // A lost session can't come back, so the chat leaves the Return list (local only).
    if (refusal?.kind === "session_lost") void endSeat(this.chatId, refusal).catch(() => undefined);
    this.stopped = true;
    this.ready = false;
    this.socket?.disconnect();
    this.releaseLock?.();
    this.releaseLock = null;
    if (this.endTimer) clearTimeout(this.endTimer);
    this.dispatch({ t: "end", refusal, clear: opts.clear });
  }

  /**
   * "Use it here" (ZCOR-2): what this tab hasn't sent goes to the tab that took the seat, which
   * sends it. Same origin, in memory only. In flight goes as queued: the resend keeps its cmid,
   * so the server stores it once.
   */
  private handOver(): void {
    const unsent = this.state.messages.filter((m) => isUnsent(m) && m.plaintext !== null);
    if (!this.channel || unsent.length === 0) return;
    // View once never waits in the queue (D8): in flight, it arrives as Not sent.
    const queued = (m: ChatMessage) => (m.burnAfterReading ? { sendFailed: true } : { queued: true });
    this.channel.postMessage(unsent.map((m) => ({ ...m, pending: false, ...(m.pending ? queued(m) : {}) })));
    for (const m of unsent) this.dispatch({ t: "remove", messageId: m.messageId });
  }

  /** The other tab's unsent messages, after "Use it here". One its send already landed only gets its text back. */
  private adopt(msgs: ChatMessage[]): void {
    for (const m of msgs) {
      const landed = this.state.messages.find((x) => x.clientMessageId === m.clientMessageId && !isUnsent(x));
      if (landed) {
        this.plaintext.set(cacheKey(landed), { text: m.plaintext ?? "" });
        this.dispatch({ t: "upsert", msg: { ...landed, plaintext: m.plaintext }, existingOnly: true });
      } else if (!this.state.messages.some((x) => x.clientMessageId === m.clientMessageId)) this.dispatch({ t: "add", msg: m });
    }
    void this.flushQueue().catch(() => undefined);
  }

  /** Deletes everything local for the chat (COR-8, SEC-7). A blocked delete is left to the sweep. */
  private async forgetLocal(): Promise<void> {
    this.plaintext.clear();
    this.pendingDecrypt.clear();
    forgetOpenChat(this.chatId);
    try {
      await forgetChat(this.chatId);
    } catch {
      // marked forgotten: the next sweep finishes it
    }
  }

  private bootFailed(err: unknown): void {
    // A seat whose database is gone can never connect (COR-11): drop the stray seat.
    if (err instanceof Error && err.message === "NO_CHAT_IDENTITY") {
      this.stop({ kind: "not_seated" });
      void this.forgetLocal();
      return;
    }
    this.dispatch({ t: "status", status: "error" });
  }

  private async boot(gen: number, steal: boolean): Promise<void> {
    const { chatId } = this;
    const seat = await getSeat(chatId);
    if (gen !== this.gen) return;
    if (!seat || seat.forgotten) return this.stop({ kind: "not_seated" });
    if (seat.ended) return this.stop(seat.ended);
    this.seat = seat;
    this.claimPending = !seat.claimed;

    if (!this.releaseLock) {
      const onLost = () => {
        if (gen === this.gen) this.stop({ kind: "moved" });
      };
      let release = await acquireSeatLock(chatId, steal, onLost);
      // Our own previous run (a remount) may still be letting go of it: ask once more.
      if (!release && gen === this.gen) {
        await new Promise((r) => setTimeout(r, LOCK_RETRY_MS));
        release = await acquireSeatLock(chatId, steal, onLost);
      }
      if (gen !== this.gen) return release?.();
      if (!release) return this.stop({ kind: "other_tab" });
      this.releaseLock = release;
    }

    const selfId = await getDeviceId(chatId);
    const local = await loadLocal(chatId);
    if (gen !== this.gen) return;
    this.selfId = selfId;
    this.hidden = new Set(local.hidden);
    this.burns = new Set(local.burns);
    this.deletes = new Set(local.deletes ?? []);
    this.nicknames = { ...local.nicknames };
    this.dispatch({ t: "self", selfId });
    this.connect(gen);
  }

  /** A hello failed or couldn't go: try again later, not at once. */
  private revive(gen: number): void {
    if (this.reviveTimer) clearTimeout(this.reviveTimer);
    this.reviveTimer = setTimeout(() => {
      this.reviveTimer = null;
      if (this.alive(gen) && this.socket && !this.socket.active) this.socket.connect();
    }, RETRY_AFTER_DROP_MS);
  }

  private connect(gen: number): void {
    // It never gives up on its own: a phone can be offline for minutes (#1, P-A7). Only the room's
    // 4404 or 4410 ends it.
    const socket = new RoomSocket(this.chatId, this.seat?.secret);
    this.socket = socket;
    const selfId = this.selfId!;

    /** Before the hello ack, room events wait so its sync can't undo them. */
    const afterAck = (apply: () => void) => (this.ready ? apply() : void this.early.push(apply));

    // Every (re)connect sends its own hello, the room's first frame (#1).
    socket.on("connect", () => {
      this.early = [];
      void this.hello(gen, socket.id);
    });

    socket.on(ChatEvents.MessageCreated, (envelope) =>
      afterAck(() => {
        // Their message ends their typing: a sender sends no stop with it (typingSend).
        if (envelope.senderDeviceId !== this.selfId) this.dispatch({ t: "typing", on: false });
        void this.processEnvelope(envelope);
      }),
    );

    socket.on(ChatEvents.MessageDeleted, ({ messageId }) =>
      afterAck(() => {
        this.pendingDecrypt.delete(messageId);
        if (this.burns.delete(messageId)) this.persistLocal();
        this.dispatch({ t: "deleted", messageId });
      }),
    );

    socket.on(ChatEvents.ParticipantJoined, (p) =>
      afterAck(() => {
        this.syncedWithoutPeer = false;
        const first = !this.state.joined;
        this.dispatch({ t: "joined", participant: p.participant });
        if (first) this.notice({ kind: "peer_joined" });
      }),
    );

    socket.on(ChatEvents.Presence, (p) =>
      afterAck(() => {
        this.dispatch({ t: "presence", participantId: p.participantId, online: p.online });
        // Their sync holds our nickname while it lives; once it expired, it goes again.
        const { sentExpiresAt } = this.nicknames;
        if (p.online && p.participantId !== selfId && !(sentExpiresAt && this.serverNow() < Date.parse(sentExpiresAt)))
          this.resendNicknameUnlessQueued();
      }),
    );

    socket.on(ChatEvents.ParticipantLeft, (p) => afterAck(() => this.dispatch({ t: "left", participantId: p.participantId })));

    socket.on(ChatEvents.Ended, (p: ChatEndedPayload) => {
      const by = p.by ? (p.by === selfId ? "you" : "contact") : null;
      this.stop({ kind: "ended", reason: p.reason, by }, { clear: true });
      // An authenticated live end: the seat can't continue, so nothing is kept (COR-8).
      void this.forgetLocal();
    });

    socket.on(ChatEvents.SeatMoved, () => this.stop({ kind: "moved" }));
    socket.on(ChatEvents.TypingStart, () => this.dispatch({ t: "typing", on: true }));
    socket.on(ChatEvents.TypingStop, () => this.dispatch({ t: "typing", on: false }));
    socket.on(ChatEvents.MessageSeen, (p) => this.dispatch({ t: "seen", messageId: p.messageId }));
    socket.on(ChatEvents.Error, (p) => {
      if (p?.code === "RATE_LIMITED") this.notice({ kind: "rate_limited" });
      // Before closing a socket on a missing or ended chat (4404, 4410), the room says which.
      if (p?.code === "CHAT_NOT_FOUND" || p?.code === "CHAT_ENDED") void this.refuse({ ok: false, ...p } as HelloRefusal);
    });
    socket.on("disconnect", (code) => {
      this.ready = false;
      if (this.stopped) return;
      this.dispatch({ t: "status", status: "disconnected" });
      // Final: socket.ts doesn't reconnect after these, so neither does the session.
      if (code === RoomCloseCode.NotFound) void this.refuse({ ok: false, code: "CHAT_NOT_FOUND" });
      if (code === RoomCloseCode.Ended) void this.refuse({ ok: false, code: "CHAT_ENDED" });
    });
    socket.on("connect_error", () => {
      if (!this.stopped) this.dispatch({ t: "status", status: "error" });
    });
    socket.connect();
  }

  /**
   * A final refusal (the hello's, or the room's before it closes with 4404 or 4410) ends the chat
   * here. False when `r` is one to retry.
   */
  private async refuse(r: HelloRefusal): Promise<boolean> {
    const intent = this.seat?.claimed ? "rejoin" : "claim";
    const found = refusalFor(r, this.selfId ?? "");
    // This browser was in the chat: "no chat with that code" would read as a typo.
    const refusal: Refusal | null = found?.kind === "not_found" && intent === "rejoin" ? { kind: "gone" } : found;
    if (!refusal) return false;
    if (this.stopped) return true;
    this.stop(refusal);
    if (refusalForgetsChat(refusal, intent)) await this.forgetLocal();
    // A rejoin keeps its keys until the sweep, but the chat leaves the Return list (ZCOR-1).
    else if (intent === "rejoin") await endSeat(this.chatId, refusal).catch(() => undefined);
    return true;
  }

  private async hello(gen: number, connectionId: string | undefined): Promise<void> {
    const socket = this.socket;
    const seat = this.seat;
    const selfId = this.selfId;
    if (!socket || !seat || !selfId || !this.alive(gen)) return;
    const { chatId } = this;
    const intent = seat.claimed ? "rejoin" : "claim";
    let device: Awaited<ReturnType<typeof helloDevice>>;
    try {
      device = await helloDevice(chatId);
    } catch (err) {
      if (!this.alive(gen)) return;
      // The chat's keys went after boot (another tab's sweep or forget): it can never connect (ZCOR-7).
      if (err instanceof Error && err.message === "NO_CHAT_IDENTITY") return this.bootFailed(err);
      if (socket.id !== connectionId) return;
      // Can't read the device (IndexedDB). A client-side disconnect stops the socket's own
      // retries, so schedule one.
      socket.disconnect();
      this.dispatch({ t: "status", status: "error" });
      return this.revive(gen);
    }
    if (!this.alive(gen)) return;
    if (!socket.connected || socket.id !== connectionId) return this.revive(gen);
    const ack: ClientHelloAck | null = await socket
      .request(ChatEvents.ClientHello, { chatId, intent, seatSecret: seat.secret, e2eeProtocol: E2EE_PROTOCOL, e2eeDevice: device }, HELLO_TIMEOUT_MS)
      .catch(() => null);
    if (!this.alive(gen)) return;
    // Dropped by the server mid-hello: socket.id is gone, so retry later rather than stall.
    if (socket.id !== connectionId) {
      if (!socket.connected) this.revive(gen);
      return;
    }
    if (!ack) {
      socket.disconnect();
      return this.revive(gen);
    }
    if (!ack.ok) {
      if (ack.code === "CLIENT_OUTDATED") {
        this.stop(null);
        this.dispatch({ t: "outdated" });
        return reloadIntoNewVersion();
      }
      if (await this.refuse(ack)) return;
      // Once per failure streak: the retry loop must not stack a toast every 5 s.
      const kind = ack.code === "RATE_LIMITED" ? "rate_limited" : "unreachable";
      if (this.helloNotice !== kind) this.notice({ kind });
      this.helloNotice = kind;
      socket.disconnect();
      this.dispatch({ t: "status", status: "error" });
      return this.revive(gen);
    }
    try {
      await this.helloOk(gen, connectionId, ack);
    } catch {
      // Anything after the ack that throws (IndexedDB) must not leave a connected socket that
      // never becomes ready: drop it so Try again and the retry timer work (COR-3).
      if (!this.alive(gen)) return;
      this.ready = false;
      socket.disconnect();
      this.dispatch({ t: "status", status: "error" });
      this.revive(gen);
    }
  }

  private async helloOk(gen: number, connectionId: string | undefined, ack: HelloOk): Promise<void> {
    const { chatId } = this;
    const socket = this.socket!;
    const selfId = this.selfId!;
    this.skew = skewOf(ack.sync.serverNow);
    await markSeatClaimed(chatId, ack.chatEndsAt, this.skew);
    if (!this.seat!.claimed) this.seat = (await getSeat(chatId)) ?? { ...this.seat!, claimed: true };
    if (!this.alive(gen) || socket.id !== connectionId) return;

    // Ready only now: room events until here waited in `early` (P-A5 race).
    this.ready = true;
    // A stop lost while we were away: the room may not have told them we went.
    this.closeTyping();
    this.helloNotice = null;
    const peer = ack.roster.find((p) => p.participantId !== selfId) ?? null;
    // Our sends that were in flight on the old socket: the sync says whether they landed.
    const inFlight = this.state.messages.filter((m) => m.pending && m.clientMessageId);
    // Deleted while in flight: if it landed, delete it for both now (COR-7).
    const landedDeletes = ack.sync.messages.filter(
      (m) => m.senderDeviceId === selfId && m.clientMessageId && this.deleteOnAck.has(m.clientMessageId),
    );
    const visible = ack.sync.messages.filter(
      (m) => (!this.isHidden(m) || this.viewOnceTimers.has(m.messageId)) && !landedDeletes.includes(m),
    );
    const early = this.early.splice(0);
    // The joined moment (L3), anchored before this sync's messages. Our claim: the joiner's
    // row, even if an earlier claim ack was lost to a reconnect. A contact who took the seat
    // while our socket was down: the creator's row and notice, which the live
    // ParticipantJoined never reached. The sync below then sets their real presence.
    if (this.claimPending && peer) this.dispatch({ t: "arrived" });
    else if (this.syncedWithoutPeer && peer?.state === "active" && !this.state.joined) {
      this.dispatch({ t: "joined", participant: peer });
      this.notice({ kind: "peer_joined" });
    }
    this.claimPending = false;
    this.syncedWithoutPeer = !peer;
    this.dispatch({
      t: "synced",
      peer,
      self: ack.self,
      chatTtl: ack.chatTtl,
      chatEndsAt: ack.chatEndsAt,
      // A revealed view-once message still counting down stays for its 2 s.
      sync: { ids: ack.sync.ids.filter((id) => !this.burns.has(id) || this.viewOnceTimers.has(id)), messages: visible },
      plaintextOf: (e) => this.plaintext.get(cacheKey(e))?.text ?? null,
    });
    // Nicknames aren't in the roster any more: they come from the chat's database and from controls.
    if (this.nicknames.mine !== undefined) this.dispatch({ t: "nickname", participantId: selfId, nickname: this.nicknames.mine });
    if (peer && this.nicknames.peer !== undefined) this.dispatch({ t: "nickname", participantId: peer.participantId, nickname: this.nicknames.peer });
    this.scheduleEnd(ack.chatEndsAt);
    // What didn't land goes again; the server stores a resend once (COR-7). View once never
    // waits in the queue (D8): it becomes Not sent, with Retry.
    for (const m of inFlight)
      if (m.burnAfterReading) this.dispatch({ t: "patch", cmid: m.clientMessageId!, patch: { pending: false, sendFailed: true } });
    this.dispatch({ t: "requeue", cmids: inFlight.filter((m) => !m.burnAfterReading).map((m) => m.clientMessageId!) });
    // Kept and retried like a delete past its Undo window (ZCOR-4): sent below with the rest.
    for (const m of landedDeletes) this.deletes.add(m.messageId);
    if (landedDeletes.length) this.hide(...landedDeletes.map((m) => m.messageId));
    this.deleteOnAck.clear();

    for (const m of visible) if (m.senderDeviceId !== selfId) void this.processEnvelope(m, false);
    // Messages and deletes that raced the ack win over the older sync.
    for (const apply of early) apply();

    if (this.seat!.creator) await this.publishBundle();
    await this.refreshKeys();
    if (!this.alive(gen)) return;
    // The joiner founds the chat's one session with a hidden connect, sent until the server
    // stores it, and once more per run while the creator hasn't answered. The creator answers
    // once per run after accepting, since an answer lost to a reload would leave the joiner
    // pending (SPEC §8 consumer rule). Both are at-least-once; duplicates are hidden controls.
    const owesConnect = this.seat!.creator ? this.keys === "ready" : this.keys === "waiting" || this.keys === "connecting";
    if (!this.connectSent && owesConnect) this.queueControl(CONTROL_CONNECT);
    // The contact reads our nickname from their own sync; it goes again only once it expired there.
    const { sent } = this.nicknames;
    if (!(sent && ack.sync.ids.includes(sent))) this.resendNicknameUnlessQueued();
    this.settlePending();
    this.helloSettled = true;
    if (!this.seenTimer) this.flushSeen();
    await this.flushControls();
    await this.flushQueue();
  }

  private scheduleEnd(chatEndsAt: number): void {
    if (this.endTimer) clearTimeout(this.endTimer);
    // Every chat ends at chatEndsAt (D6), on server time, whether or not anyone reconnects.
    this.endTimer = later(() => {
      if (this.stopped) return;
      this.stop({ kind: "ended", reason: "expired", by: null }, { clear: true });
      void this.forgetLocal();
    }, chatEndsAt - this.skew - Date.now());
  }

  /** Messages leave the screen when they expire on the server (D6), on server time. */
  private scheduleExpiry(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    const due = this.state.messages.filter((m) => !isUnsent(m) && m.expiresAt).map((m) => Date.parse(m.expiresAt));
    if (due.length === 0) return;
    // Timers run on the monotonic clock and the check on the wall clock: re-arm every time, or a
    // clock a few ms behind leaves a burned message on screen (ZCOR-3).
    this.expiryTimer = later(() => {
      this.dispatch({ t: "expire", serverNow: Date.now() + this.skew });
      this.scheduleExpiry();
    }, Math.min(...due) - this.skew - Date.now());
  }

  // ── Keys ───────────────────────────────────────────────────────────────────

  /**
   * The creator publishes its bundle (SPEC §16 item 4), and the link shows only once the server has
   * it: a joiner checks that bundle against the link before claiming.
   */
  private async publishBundle(): Promise<void> {
    const socket = this.socket;
    const self = this.selfId;
    if (!socket?.connected || !this.ready || !self) return;
    const link = await creatorInvite(this.chatId);
    if (!link || socket !== this.socket) return;
    const ack = await socket
      .request(ChatEvents.PrekeyBundlePublish, { v: 3, chatId: this.chatId, participantId: self, bundle: link.bundle }, SEND_TIMEOUT_MS)
      .catch(() => null);
    if (ack?.ok && socket === this.socket) this.dispatch({ t: "invite", invite: link.invite });
  }

  /**
   * Where the one session stands. Lost ends the chat here (SPEC §8); founded shows the safety
   * number. One check runs at a time: anyone who asks during it shares it, and it reads once
   * more after, so no caller is left with an answer from before its own change.
   */
  private refreshKeys(): Promise<void> {
    if (this.keysCheck) {
      this.keysAgain = true;
      return this.keysCheck;
    }
    const gen = this.gen;
    const check = (async () => {
      try {
        do {
          this.keysAgain = false;
          await this.checkKeys();
        } while (this.keysAgain && gen === this.gen);
      } finally {
        // A restart (reset) already dropped this one: leave the new run's check alone.
        if (gen === this.gen) this.keysCheck = null;
      }
    })();
    this.keysCheck = check;
    return check;
  }

  private async checkKeys(): Promise<void> {
    const gen = this.gen;
    const keys = await keyStatus(this.chatId);
    // A run that ended (or restarted) while this read was in flight must not touch the new one.
    if (!this.alive(gen)) return;
    this.keys = keys;
    if (keys === "lost") return this.stop({ kind: "session_lost" });
    this.dispatch({ t: "keys", keys });
    if (keys === "waiting") return;
    this.dispatch({ t: "safety", groups: await peerSafetyGroups(this.chatId) });
    // Only ever up from here: a stale read must not undo a fresh Mark verified.
    if (await isVerified(this.chatId)) this.dispatch({ t: "verified", on: true });
  }

  /** Messages can go once the session exists: founded by us (joiner) or accepted (creator). */
  private async canSend(): Promise<boolean> {
    const keys = await keyStatus(this.chatId);
    return keys === "ready" || keys === "connecting";
  }

  private queueControl(text: string): void {
    if (!this.controls.some((c) => c.text === text)) this.controls.push({ cmid: crypto.randomUUID(), text });
  }

  private resendNicknameUnlessQueued(): void {
    if (!this.controls.some((c) => nicknameOf(c.text) !== null)) this.resendNickname();
  }

  /** Our nickname goes (again); a newer one replaces any still queued. */
  private resendNickname(): void {
    const mine = this.nicknames.mine;
    if (mine === undefined) return;
    this.controls = this.controls.filter((c) => nicknameOf(c.text) === null);
    this.queueControl(nicknameControl(mine));
    if (this.ready) void this.flushControls().catch(() => undefined);
  }

  /**
   * The founding reached us (creator): answer with our connect at once (SPEC §8 consumer rule),
   * then send what was queued while waiting.
   */
  private onAccepted(): void {
    this.queueControl(CONTROL_CONNECT);
    void (async () => {
      await this.flushControls();
      await this.flushQueue();
    })().catch(() => undefined);
  }

  /** Controls go until each is acked; a failure keeps it for the next hello (COR-4). */
  private async flushControls(): Promise<void> {
    // One sender at a time: two hellos must not both send controls[0].
    if (this.flushingControls) return;
    const gen = this.gen;
    this.flushingControls = true;
    try {
      let sent = false;
      for (let c = this.controls[0]; c; c = this.controls[0]) {
        const body = await encryptOutgoing(this.chatId, c.text);
        const stored = body === null ? null : await this.sendHidden(body, c.cmid);
        if (stored === null) break;
        if (this.controls[0] === c) this.controls = this.controls.slice(1);
        if (nicknameOf(c.text) !== null) {
          this.nicknames.sent = stored.messageId;
          this.nicknames.sentExpiresAt = stored.expiresAt;
          this.persistLocal();
        }
        if (c.text === CONTROL_CONNECT) this.connectSent = true;
        sent = true;
      }
      // The joiner's connect founds the session: the safety number and the queue follow.
      if (sent && gen === this.gen && this.keys !== "ready") await this.refreshKeys();
    } finally {
      // A run that finished after a restart must not clear the new run's flag.
      if (gen === this.gen) this.flushingControls = false;
    }
  }

  // ── Incoming ───────────────────────────────────────────────────────────────

  private isHidden(m: MessageEnvelope): boolean {
    return this.hidden.has(m.messageId) || this.burns.has(m.messageId) || (m.clientMessageId !== undefined && this.hidden.has(m.clientMessageId));
  }

  private hide(...ids: string[]): void {
    for (const id of ids) this.hidden.add(id);
    this.persistLocal();
  }

  private persistLocal(): void {
    // Before boot loaded the stored ids (a restart), writing would erase them.
    if (this.selfId === null) return;
    const nicknames = Object.keys(this.nicknames).length ? { nicknames: { ...this.nicknames } } : {};
    void saveLocal(this.chatId, { hidden: [...this.hidden], burns: [...this.burns], deletes: [...this.deletes], ...nicknames }).catch(() => undefined);
  }

  /** What the UI shows for an envelope, or null for nothing (control messages). */
  private async decryptEnvelope(envelope: MessageEnvelope): Promise<ChatMessage | null> {
    if (envelope.bodyType !== MessageBodyType.E2EE) return null;
    // Own messages are never decrypted: their plaintext is the copy we sent.
    if (envelope.senderDeviceId === this.selfId) {
      const text = this.plaintext.get(cacheKey(envelope))?.text ?? null;
      return { ...envelope, plaintext: text, ...(text === null ? { unreadable: true } : {}) };
    }
    const cached = this.plaintext.get(cacheKey(envelope));
    if (cached) return received(envelope, cached.text);
    const outcome = await decryptIncoming(this.chatId, envelope.senderDeviceId, envelope.body);
    if (outcome.kind === "lost") {
      this.stop({ kind: "session_lost" });
      return { ...envelope, plaintext: null, unreadable: true };
    }
    if (outcome.kind !== "failed" && outcome.accepted) this.onAccepted();
    // The first message from them makes the session ready here: the creator accepted it, or it
    // answered the joiner's founding.
    if (outcome.kind !== "failed" && this.keys !== "ready") void this.refreshKeys().catch(() => undefined);
    if (outcome.kind === "control") {
      const nickname = nicknameOf(outcome.text);
      if (nickname !== null) {
        this.nicknames.peer = nickname;
        this.dispatch({ t: "nickname", participantId: envelope.senderDeviceId, nickname });
        this.persistLocal();
      }
      return null;
    }
    if (outcome.kind === "text") {
      this.pendingDecrypt.delete(envelope.messageId);
      // Cleared or deleted while this decrypt ran (D11): no plaintext comes back into memory.
      if (!this.isHidden(envelope))
        this.plaintext.set(cacheKey(envelope), { text: outcome.text, message: outcome.message, messageKey: outcome.messageKey });
      return received(envelope, outcome.text);
    }
    // Failed: only this message is dropped (SPEC §8).
    return { ...envelope, plaintext: null, unreadable: true };
  }

  /** Shows a decrypted message: reactions go to the reaction map, everything else the list. */
  private applyMessage(envelope: MessageEnvelope, dm: ChatMessage | null, live: boolean): void {
    const reaction = dm?.plaintext ? parseBrnrReactionBody(dm.plaintext) : null;
    if (dm === null || reaction !== null) {
      this.hide(envelope.messageId);
      this.dispatch({ t: "remove", messageId: envelope.messageId });
      if (reaction) {
        const { emoji, targetMessageId } = reaction._brnrReaction;
        this.dispatch({ t: "reaction", target: targetMessageId, sender: envelope.senderDeviceId, emoji });
      }
      return;
    }
    // A synced or retried message deleted meanwhile must not come back.
    this.dispatch({ t: "upsert", msg: dm, existingOnly: !live });
  }

  /** `live`: a new message from the room, added if missing. Otherwise only an existing row is updated. */
  private processEnvelope(envelope: MessageEnvelope, live = true): Promise<void> {
    const gen = this.gen;
    const next = this.decryptChain.then(async () => {
      if (gen !== this.gen || this.isHidden(envelope)) return;
      let dm: ChatMessage | null;
      try {
        dm = await this.decryptEnvelope(envelope);
      } catch {
        // A storage error, not a crypto one: show the row and try again later (COR-3).
        this.pendingDecrypt.set(envelope.messageId, envelope);
        dm = { ...envelope, plaintext: null, retrying: true };
      }
      if (gen === this.gen) this.applyMessage(envelope, dm, live);
    });
    this.decryptChain = next.catch(() => undefined);
    return next;
  }

  /** Burns and deletes the server hasn't acked: the next few go, the rest at the next tick. */
  private settlePending(): void {
    const burns = [...this.burns].filter((id) => !this.viewOnceTimers.has(id)).map((id) => () => this.sendBurn(id));
    const deletes = [...this.deletes].map((id) => () => this.sendDelete(id));
    for (const send of [...burns, ...deletes].slice(0, SETTLE_BATCH)) void send();
  }

  private retryPending(): void {
    const waiting = [...this.pendingDecrypt.values()];
    this.pendingDecrypt.clear();
    for (const env of waiting) void this.processEnvelope(env, false);
  }

  // ── Outgoing ───────────────────────────────────────────────────────────────

  /** Sends a body nobody sees (control message, reaction). Its id and expiry once stored, else null. */
  private async sendHidden(body: string, cmid: string = crypto.randomUUID()): Promise<{ messageId: string; expiresAt: string } | null> {
    const socket = this.socket;
    if (!socket?.connected || !this.ready) return null;
    // Hidden before it's sent, so a resync after a lost ack still never shows it (COR-10).
    this.hide(cmid);
    const ack = await socket
      .request(ChatEvents.SendMessage, { chatId: this.chatId, clientMessageId: cmid, bodyType: MessageBodyType.E2EE, body }, SEND_TIMEOUT_MS)
      .catch(() => null);
    if (!ack?.ok) return null;
    this.hide(ack.messageId);
    return { messageId: ack.messageId, expiresAt: ack.expiresAt };
  }

  /**
   * Encrypts and sends one message, waiting for the server's ack. False when it can't go yet
   * (no session: back to the queue), failed (Not sent), or its fate is unknown (lost ack:
   * the next hello's sync settles it).
   */
  private async sendOne(cmid: string): Promise<boolean> {
    const gen = this.gen;
    const socket = this.socket;
    // From the session's own store, never a render behind (COR-2).
    const msg = this.state.messages.find((m) => m.clientMessageId === cmid && isUnsent(m));
    if (!msg || msg.plaintext === null || !socket?.connected || !this.ready) return false;
    const connectionId = socket.id;
    const attempt = (this.attempts.get(cmid) ?? 0) + 1;
    this.attempts.set(cmid, attempt);
    const patch = (p: Partial<ChatMessage>) => {
      if (gen === this.gen && this.attempts.get(cmid) === attempt) this.dispatch({ t: "patch", cmid, patch: p });
    };
    patch({ queued: false, pending: true, sendFailed: false });
    let body: string | null;
    try {
      body = await encryptOutgoing(this.chatId, msg.burnAfterReading ? viewOnceBody(msg.plaintext) : msg.plaintext);
    } catch {
      // Storage error (closed database, quota): Not sent, with Retry (COR-3).
      patch({ pending: false, sendFailed: true });
      return false;
    }
    if (body === null) {
      patch({ queued: true, pending: false });
      return false;
    }
    // Reconnected while encrypting: the new hello isn't acked, so it waits in the queue.
    if (!this.ready || socket !== this.socket || socket.id !== connectionId) {
      // View once never waits in the queue (D8).
      patch(msg.burnAfterReading ? { pending: false, sendFailed: true } : { queued: true, pending: false });
      return false;
    }
    const payload: SendMessagePayload = {
      chatId: this.chatId,
      clientMessageId: cmid,
      bodyType: MessageBodyType.E2EE,
      body,
      ...(msg.burnAfterReading ? { burnAfterReading: true } : {}),
    };
    const ack = await socket.request(ChatEvents.SendMessage, payload, SEND_TIMEOUT_MS).catch(() => null);
    if (gen !== this.gen) return false;
    if (ack === null) {
      // No ack: stored or not, we can't tell. It stays "sending"; a fresh hello's sync shows
      // whether it landed, and a resend is stored once (COR-7). A close already brings one.
      if (socket.connected && socket.id === connectionId && !this.stopped) socket.disconnect().connect();
      return false;
    }
    if (!ack.ok) {
      // The room took it as not ready (no hello on this connection yet): it stays Sending and
      // the hello's sync settles it (ZCOR-8). On a ready socket, rehello so that happens.
      if (ack.code === "NOT_READY") {
        if (this.ready && socket === this.socket && socket.connected) socket.disconnect().connect();
        return false;
      }
      patch({ pending: false, sendFailed: true });
      // The chat ended under us: a fresh hello learns how, and shows it.
      if (ack.code === "CHAT_ENDED") socket.disconnect().connect();
      if (ack.code === "RATE_LIMITED") this.notice({ kind: "rate_limited" });
      if (ack.code === "CHAT_STORAGE_FULL") this.notice({ kind: "chat_full" });
      if (ack.code === "BUSY") this.notice({ kind: "busy" });
      return false;
    }
    this.skew = skewOf(ack.serverNow);
    // Deleted while in flight: kept and retried like a delete past its window, and its text is
    // never cached, so a lost delete can't bring it back (ZCOR-4).
    if (this.deleteOnAck.delete(cmid)) {
      this.deletes.add(ack.messageId);
      this.hide(ack.messageId);
      void this.sendDelete(ack.messageId);
      return true;
    }
    if (!this.hidden.has(ack.messageId) && !this.hidden.has(cmid)) this.plaintext.set(`${msg.senderDeviceId}|${ack.messageId}`, { text: msg.plaintext });
    patch({ messageId: ack.messageId, createdAt: ack.createdAt, expiresAt: ack.expiresAt, pending: false, queued: false, sendFailed: false });
    // Stored, so it reaches them and ends our typing there (their MessageCreated handler).
    if (!this.typing) this.typingOpen = false;
    return true;
  }

  /** Sends queued messages in order, one at a time, once the chat's session exists (D8). */
  private async flushQueue(): Promise<void> {
    if (!this.ready) return;
    // A flush is running: it picks up whatever was queued meanwhile before it stops.
    if (this.flushing) {
      this.flushAgain = true;
      return;
    }
    const gen = this.gen;
    this.flushing = true;
    try {
      do {
        this.flushAgain = false;
        if (!(await this.canSend())) return;
        const queued = this.state.messages.flatMap((m) => (m.queued && m.clientMessageId ? [m.clientMessageId] : []));
        const { failed } = await flushSerially(queued, (cmid) => this.sendOne(cmid));
        if (failed) return;
      } while (this.flushAgain && this.ready);
    } finally {
      // A run that finished after a restart leaves the new run's flags alone.
      if (gen === this.gen) {
        this.flushing = false;
        // Asked to flush while a run was failing: that request still counts.
        if (this.flushAgain && this.ready) {
          this.flushAgain = false;
          void this.flushQueue().catch(() => undefined);
        }
      }
    }
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  /**
   * Shows the message at once. It sends now when the chat's session exists, and waits in the
   * queue otherwise (D8): before they join, while offline, or until the session is founded.
   */
  sendMessage = (text: string, opts?: { burnAfterReading?: boolean }): void => {
    const selfId = this.selfId;
    if (!selfId || this.stopped) return;
    const gen = this.gen;
    const cmid = crypto.randomUUID();
    const createdAt = new Date(Date.now() + this.skew).toISOString();
    const viewOnce = Boolean(opts?.burnAfterReading);
    const typed = this.typingEndsWithSend();
    void (async () => {
      const keysOk = await this.canSend().catch(() => false);
      if (gen !== this.gen) return;
      const sendNow = this.ready && keysOk && !this.state.messages.some((m) => m.queued);
      if (typed && !sendNow && this.ready) this.typingFrame(ChatEvents.TypingStop, selfId);
      const refused = sendNow ? null : this.queueRefusal(this.state.messages, viewOnce);
      this.dispatch({
        t: "add",
        msg: {
          messageId: cmid,
          chatId: this.chatId,
          senderDeviceId: selfId,
          createdAt,
          expiresAt: "",
          bodyType: MessageBodyType.E2EE,
          body: "",
          clientMessageId: cmid,
          plaintext: text,
          ...(viewOnce ? { burnAfterReading: true } : {}),
          ...(sendNow
            ? { pending: true }
            : refused
              ? { sendFailed: true, ...(refused === "plain" ? {} : { failReason: refused }) }
              : { queued: true }),
        },
      });
      if (sendNow) {
        if (!(await this.sendOne(cmid))) {
          this.closeTyping();
          await this.flushQueue();
        }
      } else if (!refused) await this.flushQueue();
    })().catch(() => undefined);
  };

  /**
   * D8's queue rules. "View once can't wait for your contact to join" is only true before
   * they have; with a contact who is just unreachable it is a plain Not sent.
   */
  private queueRefusal(messages: ReadonlyArray<ChatMessage>, viewOnce: boolean): ChatMessage["failReason"] | "plain" | null {
    const r = queueRefusal(messages, viewOnce);
    return r === "view_once" && this.state.peer ? "plain" : r;
  }

  /** A Not sent message goes back to the end of the queue, under the queue's rules (D8). */
  retryMessage = (cmid: string): void => {
    const m = this.state.messages.find((x) => x.clientMessageId === cmid && x.sendFailed);
    if (!m) return;
    const live = this.ready && this.state.peer?.state === "active";
    const rest = this.state.messages.filter((x) => x !== m);
    const refused = live ? null : this.queueRefusal(rest, Boolean(m.burnAfterReading));
    this.dispatch({ t: "remove", messageId: m.messageId });
    this.dispatch({
      t: "add",
      msg: refused
        ? { ...m, failReason: refused === "plain" ? undefined : refused }
        : { ...m, sendFailed: false, failReason: undefined, queued: true },
    });
    if (!refused) void this.flushQueue().catch(() => undefined);
  };

  /** One reaction per person, shown at once and taken back if it can't be sent (COR-12, CQ-18). */
  sendReaction = (emoji: string, targetMessageId: string): void => {
    const selfId = this.selfId;
    if (!selfId || !this.ready) return;
    const prev = this.state.reactions.get(targetMessageId)?.get(selfId) ?? null;
    this.dispatch({ t: "reaction", target: targetMessageId, sender: selfId, emoji });
    void (async () => {
      const body = await encryptOutgoing(this.chatId, JSON.stringify({ _brnrReaction: { emoji, targetMessageId } })).catch(() => null);
      const ok = body !== null && (await this.sendHidden(body)) !== null;
      if (!ok && this.state.reactions.get(targetMessageId)?.get(selfId) === emoji)
        this.dispatch({ t: "reaction", target: targetMessageId, sender: selfId, emoji: prev });
    })();
  };

  /** Delete for both (sent messages), or just drop an unsent one. */
  deleteMessage = (messageId: string): void => {
    const m = this.state.messages.find((x) => x.messageId === messageId);
    if (!m) return;
    if (isUnsent(m)) {
      // In flight: it may land, so it's deleted for both once we know (COR-7).
      if (m.pending && m.clientMessageId) this.deleteOnAck.add(m.clientMessageId);
    } else {
      // Held for Undo first (O6): hidden here, sent only when the window closes. Offline is
      // fine: past the window it waits for the next hello, like a view-once burn.
      if (this.heldTimers.has(messageId) || this.deletes.has(messageId)) return;
      this.dispatch({ t: "hold", messageId, on: true });
      this.heldTimers.set(messageId, setTimeout(() => void this.finishDelete(messageId), UNDO_DELETE_MS));
      return;
    }
    this.dispatch({ t: "remove", messageId });
  };

  /** Undo inside the window: nothing was sent, so the message comes back. False once it's too late. */
  undoDelete = (messageId: string): boolean => {
    const t = this.heldTimers.get(messageId);
    if (!t) return false;
    clearTimeout(t);
    this.heldTimers.delete(messageId);
    this.dispatch({ t: "hold", messageId, on: false });
    return true;
  };

  /** The window closed: the delete is final here (hidden, kept until acked) and goes now if it can. */
  private finishDelete(messageId: string): Promise<void> {
    const t = this.heldTimers.get(messageId);
    if (t) clearTimeout(t);
    this.heldTimers.delete(messageId);
    this.deletes.add(messageId);
    this.hide(messageId);
    this.plaintext.forEach((_, k) => k.endsWith(`|${messageId}`) && this.plaintext.delete(k));
    this.dispatch({ t: "remove", messageId });
    this.dispatch({ t: "hold", messageId, on: false });
    if (!this.socket?.connected || !this.ready) this.notice({ kind: "delete_queued" });
    return this.sendDelete(messageId);
  }

  /** Every held delete goes now; the promise settles when the server has answered them. */
  private flushHeld(): Promise<unknown> {
    return Promise.all([...this.heldTimers.keys()].map((id) => this.finishDelete(id)));
  }

  private async sendDelete(messageId: string): Promise<void> {
    const socket = this.socket;
    if (!socket?.connected || !this.ready) return;
    const r = await socket.request(ChatEvents.DeleteMessage, { chatId: this.chatId, messageId }, SEND_TIMEOUT_MS).catch(() => null);
    // Done, or refused for good (not ours, already gone). Busy or not ready: again after the next hello.
    const settled = r && (r.ok || !["RATE_LIMITED", "NOT_READY", "INTERNAL"].includes(r.code));
    if (settled && this.deletes.delete(messageId)) this.persistLocal();
  }

  /** The server's clock, from the last hello's skew (D6): what the burn and the countdown follow. */
  serverNow = (): number => Date.now() + this.skew;

  /** serverNow − Date.now(), from the last hello. */
  get skewMs(): number {
    return this.skew;
  }

  /** This browser made the chat (seat 1); known from boot, before the socket connects. */
  get creator(): boolean {
    return this.seat?.creator === true;
  }

  /** "They match. Mark verified." (L4). False while there is no session to compare. */
  markVerified = async (): Promise<boolean> => {
    const ok = await markChatVerified(this.chatId);
    if (ok) this.dispatch({ t: "verified", on: true, now: true });
    return ok;
  };

  /** The QR for our side of the safety number (L4). */
  safetyQr = (): Promise<string | null> => safetyQr(this.chatId);

  /** A scanned QR: the contact's side of the same number marks the chat verified. */
  verifyScan = async (text: string): Promise<"match" | "mismatch" | "failed"> => {
    if (!(await verifySafetyScan(this.chatId, text))) return "mismatch";
    return (await this.markVerified()) ? "match" : "failed";
  };

  /**
   * "Clear this screen" (D11), for a wipe that can't reach the server: every message and
   * queued send leaves this tab, and their ids stay hidden so a resync can't bring them back.
   * The seat stays, so the server wipe can still be done later.
   */
  clearScreen = (): void => {
    // A held delete stays a delete: it goes when the server is back.
    void this.flushHeld();
    // One id per message (the hidden list keeps 1000): the server id, or the cmid while unsent.
    this.hide(...this.state.messages.map((m) => m.messageId), ...this.pendingDecrypt.keys());
    this.plaintext = new Map();
    this.pendingDecrypt = new Map();
    this.dispatch({ t: "clear" });
  };

  /** Resolves true once the server confirms: its ack, or the room's Ended event (D11). */
  panicWipe = async (): Promise<boolean> => {
    const socket = this.socket;
    if (!socket?.connected || !this.ready) return false;
    let onEnded: (p: ChatEndedPayload) => void = () => undefined;
    const ok = await new Promise<boolean>((resolve) => {
      onEnded = (p) => resolve(p.reason === "wiped");
      socket.once(ChatEvents.Ended, onEnded);
      socket.request(ChatEvents.PanicWipe, { chatId: this.chatId }, WIPE_TIMEOUT_MS).then(
        (r) => resolve(r.ok),
        () => resolve(false),
      );
    });
    socket.off(ChatEvents.Ended, onEnded);
    if (!ok) return false;
    this.stop({ kind: "ended", reason: "wiped", by: "you" }, { clear: true });
    await this.forgetLocal();
    return true;
  };

  /**
   * Start a new chat from the session-lost screen: this browser forgets the lost chat. The
   * session is already stopped and its socket closed, so nothing reaches the server.
   */
  forgetLost = (): Promise<void> => this.forgetLocal();

  /** Leaves for good (D2, D22): acked by the server, then everything local is deleted. */
  leaveChat = async (): Promise<boolean> => {
    const socket = this.socket;
    if (!socket?.connected || !this.ready) return false;
    await this.flushHeld(); // a delete in its Undo window lands before the seat goes
    const r = await socket.request(ChatEvents.Leave, { chatId: this.chatId }, WIPE_TIMEOUT_MS).catch(() => null);
    if (!r?.ok) return false;
    this.stop(null, { clear: true });
    await this.forgetLocal();
    return true;
  };

  /**
   * Messages a report can include, oldest first, at most 20: the contact's messages this tab
   * decrypted, which carry a disclosure the server can verify (D14). With `upTo`, the list
   * ends at that message.
   */
  getReportableMessages = (upTo?: string): ReportPreviewItem[] => {
    const selfId = this.selfId;
    let list = this.state.messages.flatMap((m) => {
      if (isUnsent(m) || m.senderDeviceId === selfId || m.plaintext === null || this.state.held.has(m.messageId)) return [];
      // A view-once message is never shown in a report (it would be read without burning).
      if (m.burnAfterReading) return [];
      return this.plaintext.get(cacheKey(m))?.messageKey !== undefined ? [{ ...m, plaintext: m.plaintext }] : [];
    });
    if (upTo) {
      const end = list.findIndex((m) => m.messageId === upTo);
      if (end < 0) return [];
      list = list.slice(0, end + 1);
    }
    const items = list.slice(-REPORT_MAX_MESSAGES).map((m) => ({ envelopeId: m.messageId, mine: false, plaintext: m.plaintext, sentAt: m.createdAt }));
    // The server seals at most REPORT_MAX_PAYLOAD_BYTES; the oldest go first until the longest note
    // still fits, so what the preview shows is what gets sent (review W4).
    const noteRoom = REPORT_NOTE_MAX_LEN * 6 + 16;
    while (items.length > 1 && reportPayloadBytes({ code: this.chatId, category: "INAPPROPRIATE", items }) + noteRoom > REPORT_MAX_PAYLOAD_BYTES)
      items.shift();
    return items;
  };

  sendReport = (category: ReportCategory, items: ReportPreviewItem[], note?: string): Promise<ReportResponseDto> => {
    const seat = this.seat;
    if (!seat) return Promise.reject(new Error("NO_ACTIVE_CHAT"));
    const disclosed: ReportDisclosureItem[] = buildDisclosures(
      items.flatMap((i) => {
        const sender = i.mine ? this.selfId : this.state.peer?.participantId;
        const c = sender ? this.plaintext.get(`${sender}|${i.envelopeId}`) : undefined;
        return c?.message && c.messageKey ? [{ envelopeId: i.envelopeId, message: c.message, messageKey: c.messageKey, plaintext: c.text }] : [];
      }),
    );
    if (disclosed.length === 0) return Promise.reject(new Error("NOTHING_TO_REPORT"));
    return submitReportApi(this.chatId, seat.secret, category, disclosed, note);
  };

  /** Try again: skip any pending backoff, or redo a boot that failed before the socket existed. */
  retryConnection = (): void => {
    if (this.stopped) return;
    this.dispatch({ t: "status", status: "connecting" });
    if (this.socket) {
      if (!this.socket.connected) this.socket.retryNow();
      return;
    }
    const gen = this.gen;
    void this.boot(gen, false).catch((err: unknown) => {
      if (gen === this.gen) this.bootFailed(err);
    });
  };

  /** Room for this many more typing frames this minute. */
  private typingRoom(): number {
    const since = Date.now() - 60_000;
    this.typingSent = this.typingSent.filter((t) => t > since);
    return TYPING_PER_MINUTE - this.typingSent.length;
  }

  private typingFrame(ev: typeof ChatEvents.TypingStart | typeof ChatEvents.TypingStop, participantId: ParticipantId): void {
    this.typingSent.push(Date.now());
    this.typingOpen = ev === ChatEvents.TypingStart;
    this.socket?.emit(ev, { chatId: this.chatId, participantId });
  }

  /**
   * They may still see us typing though we stopped: the message that would have said so wasn't
   * stored, or the stop was dropped while we were away. Sends that stop now.
   */
  private closeTyping(): void {
    if (this.typingOpen && !this.typing && this.ready && this.selfId) this.typingFrame(ChatEvents.TypingStop, this.selfId);
  }

  typingStop = (): void => {
    if (!this.typing) return;
    this.typing = false;
    if (this.typingTimer) clearTimeout(this.typingTimer);
    this.typingTimer = null;
    if (this.selfId && this.ready) this.typingFrame(ChatEvents.TypingStop, this.selfId);
  };

  /**
   * A message ends our typing for them (they clear it when it lands), so it takes no stop frame.
   * True when typing was on, so a message that can't go now sends its stop after all.
   */
  private typingEndsWithSend(): boolean {
    if (!this.typing) return false;
    this.typing = false;
    if (this.typingTimer) clearTimeout(this.typingTimer);
    this.typingTimer = null;
    return true;
  }

  typingStart = (): void => {
    const self = this.selfId;
    if (!self || !this.ready) return;
    if (!this.typing) {
      // A start goes only with room for its stop, so they never see typing that never ends.
      if (this.typingRoom() < 2) return;
      this.typing = true;
      this.typingFrame(ChatEvents.TypingStart, self);
    }
    if (this.typingTimer) clearTimeout(this.typingTimer);
    this.typingTimer = setTimeout(this.typingStop, TYPING_STOP_DEBOUNCE_MS);
  };

  /** False when it couldn't go (not connected): the caller tries again later. */
  /**
   * A receipt covers every message before it, so only a newer id goes, and at most one every 2 s:
   * the newest seen meanwhile waits and goes alone (S5 review F2a).
   */
  sendReadReceipt = (messageId: string): boolean => {
    if (!this.ready || !this.socket) return false;
    const at = (id: string) => this.state.messages.findIndex((m) => m.messageId === id);
    const last = this.seenPending ?? this.seenSent;
    if (last !== null && at(messageId) <= at(last)) return true;
    this.seenPending = messageId;
    if (!this.seenTimer) this.flushSeen();
    return true;
  };

  /** Sends the waiting receipt; one that can't go now waits for the next hello. */
  private flushSeen(): void {
    this.seenTimer = null;
    const messageId = this.seenPending;
    if (messageId === null || !this.ready || !this.socket) return;
    this.seenPending = null;
    this.socket.emit(ChatEvents.MessageSeen, { chatId: this.chatId, messageId, seenAt: new Date().toISOString() });
    this.seenSent = messageId;
    this.seenTimer = setTimeout(() => this.flushSeen(), SEEN_EVERY_MS);
  }

  private async sendBurn(messageId: string): Promise<void> {
    const socket = this.socket;
    if (!socket?.connected || !this.ready) return;
    const r = await socket.request(ChatEvents.MessageBurn, { chatId: this.chatId, messageId }, SEND_TIMEOUT_MS).catch(() => null);
    if (r?.ok && this.burns.delete(messageId)) {
      this.hidden.add(messageId);
      this.persistLocal();
    }
  }

  /**
   * "Tap to reveal" on a received view-once message (D13, A11Y-13): the text shows, and the
   * 2 s count starts now, once. Before that nothing counts, so a screen-reader or magnifier
   * user is never raced.
   */
  revealViewOnce = (messageId: string): void => {
    const m = this.state.messages.find((x) => x.messageId === messageId);
    if (!m?.burnAfterReading || m.senderDeviceId === this.selfId || m.plaintext === null) return;
    if (this.viewOnceTimers.has(messageId)) return;
    // The burn is final from the tap: kept on disk now, so a reload, close or quick exit in
    // the next 2 s can't bring it back (it goes to the server after the next hello).
    this.burns.add(messageId);
    this.persistLocal();
    this.dispatch({ t: "reveal", messageId });
    this.viewOnceTimers.set(
      messageId,
      setTimeout(() => {
        this.viewOnceTimers.delete(messageId);
        this.burnMessage(messageId);
      }, VIEW_ONCE_MS),
    );
  };

  /** Revealed messages still counting down burn now (leaving the page, a stop that keeps the screen). */
  private flushReveals(): void {
    for (const [id, t] of this.viewOnceTimers) {
      clearTimeout(t);
      this.burnMessage(id);
    }
    this.viewOnceTimers.clear();
  }

  /**
   * View once: the recipient's BRNR deletes it on the server, and here. Offline, the burn
   * waits for the next hello, and a resync never shows the message again (COR-9).
   */
  burnMessage = (messageId: string): void => {
    this.burns.add(messageId);
    this.plaintext.forEach((_, k) => k.endsWith(`|${messageId}`) && this.plaintext.delete(k));
    this.persistLocal();
    // A text-free tombstone keeps its place: nothing below jumps up under the reader.
    this.dispatch({ t: "burnt", messageId });
    void this.sendBurn(messageId);
  };

  /**
   * Chat-scoped nickname; "" clears it. It goes to the contact as a hidden E2EE control, now and
   * whenever they come online, and is kept in the chat's database, never on the server.
   */
  setNickname = (nickname: string): void => {
    const self = this.selfId;
    if (!self) return;
    const trimmed = sanitizeNickname(nickname).slice(0, NICKNAME_MAX_LEN);
    this.dispatch({ t: "nickname", participantId: self, nickname: trimmed });
    this.nicknames.mine = trimmed;
    this.persistLocal();
    this.resendNickname();
  };
}
