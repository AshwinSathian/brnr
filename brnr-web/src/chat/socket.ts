/**
 * The chat room's socket (cf-backend plan, "Public API"): one WebSocket to `/v1/rooms/<roomRef>/ws`
 * on this origin, speaking JSON frames `{id?, ev, data}`. The chat code never rides in the URL,
 * only its roomRef; the code goes in the hello frame. A frame with an `id` is answered by
 * `{id, ev: "ack", data}`. It sends a text `ping` every 60 s so idle sockets stay open, and
 * reconnects with a backoff from 1 to 30 s, except after close codes 4404 (no such chat) and 4410
 * (the chat ended), which are final. When the browser goes offline it drops the connection at
 * once (a dead socket can stay OPEN long after the network went), and when it comes back online
 * it reconnects without waiting out the backoff. A ping with no pong within PONG_WAIT_MS is a dead
 * connection too (a laptop that slept, a half-open socket).
 *
 * It offers two subprotocols: ROOM_SUBPROTOCOL and its seat's proof, so a seat's reconnect is paid
 * from the chat's budget and a stranger with the code can't lock it out (review W2).
 *
 * Nothing is buffered: an emit while closed is dropped and a request is refused, so the room's
 * first frame on every connection is the session's hello.
 */
import {
  ACK_EVENT,
  ChatEvents,
  PING_FRAME,
  PONG_FRAME,
  ROOM_SUBPROTOCOL,
  RoomCloseCode,
  SEAT_SUBPROTOCOL_PREFIX,
  roomRef,
  roomSocketPath,
  type ChatId,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from "@brnr/contracts";

export const PING_EVERY_MS = 60_000;
/** A ping unanswered this long means the connection is dead. */
export const PONG_WAIT_MS = 10_000;
export const RETRY_MIN_MS = 1_000;
export const RETRY_MAX_MS = 30_000;

/** The wait before reconnect try `n` (from 0): 1 s, doubling, at most 30 s. */
export const retryDelay = (n: number): number => Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** n);

/** What the client sends. The hello carries no token (Auth decision); the room refuses set_nickname. */
type Sends = Omit<ClientToServerEvents, typeof ChatEvents.SetNickname>;
type DataOf<E extends keyof Sends> = Parameters<Sends[E]>[0];
type AckOf<E extends keyof Sends> = Parameters<Sends[E]>[1] extends (a: infer A) => void ? A : never;

/** The socket's own events, beside the room's. `code` is the close code. */
type Listeners = ServerToClientEvents & {
  connect: () => void;
  /** An open connection closed. */
  disconnect: (code: number) => void;
  /** A connection closed before it opened. */
  connect_error: (code: number) => void;
};
/** `orig`: the listener a once() wrapper stands for, so off() can take it back. */
type Listener = ((p?: never) => void) & { orig?: unknown };

type Waiting = { resolve: (data: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> };

type Frame = { id?: number; ev: string; data: unknown };

/** A server frame, or null when the text isn't JSON or names no event. */
function parseFrame(text: string): Frame | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null; // not JSON
  }
  return typeof v === "object" && v !== null && typeof (v as Frame).ev === "string" ? (v as Frame) : null;
}

export class RoomSocket {
  /** This connection's id, while connected; a new one each time it opens. */
  id: string | undefined;
  connected = false;
  /** Connected, connecting, or waiting to reconnect. */
  active = false;

  private ws: WebSocket | null = null;
  private openedAt = 0;
  private opens = 0;
  private tries = 0;
  private nextId = 1;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly waiting = new Map<number, Waiting>();
  private readonly listeners = new Map<string, Set<Listener>>();

  /** The room's path, on this origin so it works behind the app's service binding (S6). */
  private readonly path: Promise<string>;

  /** Offered at each open; empty without a seat secret. */
  private readonly protocols: string[];

  constructor(chatId: ChatId, seatSecret?: string) {
    this.path = roomRef(chatId).then(roomSocketPath);
    this.protocols = seatSecret ? [ROOM_SUBPROTOCOL, SEAT_SUBPROTOCOL_PREFIX + seatSecret] : [];
  }

  on<E extends keyof Listeners>(ev: E, fn: Listeners[E]): this {
    (this.listeners.get(ev) ?? this.listeners.set(ev, new Set()).get(ev)!).add(fn as Listener);
    return this;
  }

  once<E extends keyof Listeners>(ev: E, fn: Listeners[E]): this {
    const once: Listener = (data?: never) => {
      this.listeners.get(ev)?.delete(once);
      (fn as Listener)(data);
    };
    once.orig = fn;
    return this.on(ev, once as Listeners[E]);
  }

  /** Removes `fn`, whether added with on() or once(). */
  off<E extends keyof Listeners>(ev: E, fn: Listeners[E]): this {
    const set = this.listeners.get(ev);
    for (const l of set ?? []) if (l === fn || l.orig === fn) set!.delete(l);
    return this;
  }

  /** Opens now, unless already open, opening, or waiting out a backoff. */
  connect(): this {
    if (this.active) return this;
    this.active = true;
    // Absent only outside a browser (the unit tests' Node).
    globalThis.addEventListener?.("offline", this.offline);
    globalThis.addEventListener?.("online", this.online);
    void this.open();
    return this;
  }

  /** Closes and stops reconnecting. */
  disconnect(): this {
    if (!this.active) return this;
    this.stop();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const ws = this.ws;
    if (ws) {
      this.drop(1000, true);
      ws.close(1000);
    }
    return this;
  }

  /**
   * Try now, skipping any backoff. A no-op while connected or while a handshake is under way, so a
   * wake, an online event and a Try again tap together still cost one upgrade (review C10).
   */
  retryNow(): this {
    if (!this.active) return this.connect();
    if (this.ws) return this;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.tries = 0;
    void this.open();
    return this;
  }

  /** A frame with no ack. Dropped while not connected. */
  emit<E extends keyof Sends>(ev: E, data: DataOf<E>): void {
    if (this.connected) this.ws!.send(JSON.stringify({ ev, data }));
  }

  /** A frame and its ack. Rejects when not connected, after `ms` without an ack, or on a close. */
  request<E extends keyof Sends>(ev: E, data: DataOf<E>, ms: number): Promise<AckOf<E>> {
    if (!this.connected) return Promise.reject(new Error("not connected"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error("timeout"));
      }, ms);
      this.waiting.set(id, { resolve: resolve as (d: unknown) => void, reject, timer });
      this.ws!.send(JSON.stringify({ id, ev, data }));
    });
  }

  private async open(): Promise<void> {
    this.retryTimer = null;
    const path = await this.path;
    // Closed while the path was worked out, or another open got here first.
    if (!this.active || this.ws) return;
    const url = new URL(path, location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(url, this.protocols);
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.openedAt = Date.now();
      this.id = `c${++this.opens}`;
      this.pingTimer = setInterval(() => {
        ws.send(PING_FRAME);
        this.pongTimer ??= setTimeout(this.offline, PONG_WAIT_MS);
      }, PING_EVERY_MS);
      this.fire("connect");
    };
    ws.onmessage = (e: MessageEvent) => this.receive(e.data as string);
    ws.onclose = (e: CloseEvent) => {
      if (ws !== this.ws) return;
      this.drop(e.code);
      if (e.code === RoomCloseCode.NotFound || e.code === RoomCloseCode.Ended) this.stop();
      if (this.active) this.retry();
    };
  }

  private retry(): void {
    this.retryTimer = setTimeout(() => void this.open(), retryDelay(this.tries++));
  }

  /** No more reconnecting. */
  private stop(): void {
    this.active = false;
    globalThis.removeEventListener?.("offline", this.offline);
    globalThis.removeEventListener?.("online", this.online);
  }

  /** The network went: the connection is dead even if no close has arrived. */
  private readonly offline = (): void => {
    const ws = this.ws;
    if (!ws) return;
    this.drop(1006);
    ws.close();
    this.retry();
  };

  /** The network is back: try now rather than at the end of the backoff. */
  private readonly online = (): void => void this.retryNow();

  private receive(text: string): void {
    if (text === PONG_FRAME) {
      if (this.pongTimer) clearTimeout(this.pongTimer);
      this.pongTimer = null;
      return;
    }
    const frame = parseFrame(text);
    // Not a frame the room sends: dropped, and the socket goes on (S5 review).
    if (!frame) return;
    if (frame.ev !== ACK_EVENT) return this.fire(frame.ev, frame.data);
    const w = this.waiting.get(frame.id ?? -1);
    if (!w) return;
    this.waiting.delete(frame.id!);
    clearTimeout(w.timer);
    w.resolve(frame.data);
  }

  /** The current connection is gone: what waited on it fails, and listeners hear why. */
  private drop(code: number, ours = false): void {
    const ws = this.ws!;
    ws.onopen = ws.onmessage = ws.onclose = null;
    this.ws = null;
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (this.pongTimer) clearTimeout(this.pongTimer);
    this.pongTimer = null;
    const was = this.connected;
    // A connection that lasted starts the backoff over; one the room closed at once doesn't.
    if (was && Date.now() - this.openedAt >= RETRY_MAX_MS) this.tries = 0;
    this.connected = false;
    this.id = undefined;
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new Error("closed"));
    }
    this.waiting.clear();
    if (was) this.fire("disconnect", code);
    else if (!ours) this.fire("connect_error", code);
  }

  private fire(ev: string, data?: unknown): void {
    for (const fn of [...(this.listeners.get(ev) ?? [])]) (fn as (d: unknown) => void)(data);
  }
}
