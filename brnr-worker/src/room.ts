/**
 * One chat: a SQLite-backed Durable Object with hibernatable sockets (cf-backend plan). The room
 * never calls out: no fetch, no stub, no timer, no waitUntil (scripts/guards.mjs). It is named by
 * roomRef(code) and stores no code; a frame's code is checked by deriving the room it names.
 *
 * Time runs on one alarm, set to the earliest of the expiry sweep, the session grace deadline,
 * chatEndsAt and, once ended, the purge at chatEndsAt + 24 h. Every path also settles the chat
 * lazily, so a late alarm never leaves an expired chat open.
 */
import { DurableObject } from "cloudflare:workers";
import {
  ACK_EVENT,
  BOX_PK_REGEX,
  CHAT_ID_REGEX,
  CHAT_TTL_SEC,
  ChatEvents,
  E2EE_PROTOCOL,
  PARTICIPANT_ID_REGEX,
  PING_FRAME,
  PONG_FRAME,
  ROOM_SUBPROTOCOL,
  RoomCloseCode,
  SEAT_SECRET_REGEX,
  SEAT_SUBPROTOCOL_PREFIX,
  roomRef,
  type AckError,
  type ChatAvailabilityResponseDto,
  type ChatEndReason,
  type ChatEndedPayload,
  type ChatErrorCode,
  type ChatParticipantPayload,
  type ChatTtlOption,
  type ClientHelloAck,
  type DeleteEnvelope,
  type MessageEnvelope,
  type SendMessageAck,
  type SyncPayload,
} from "@brnr/contracts";
import { acceptableBody, canonical, restoredBody, seatBundle, strippedBody, verifiedDisclosure } from "./e2ee";
import { Store, type ChatRow, type MessageRow, type SeatLetter, type SeatRow } from "./store";

/** Every chat ends 24 h after it was created, whatever its message timer (D6). */
export const CHAT_LIFETIME_MS = 86_400_000;
/** The tombstone outlives the chat by this long; then the room deletes everything. */
const TOMBSTONE_MS = 86_400_000;
/** Sync sends at most this many envelopes; `ids` lists every live one. */
const SYNC_MAX_MESSAGES = 200;
/** A frame this long is refused by closing the socket: a 16 KiB body, JSON-escaped, fits well under it. */
export const MAX_FRAME_CHARS = 48 * 1024;
/** A socket's 1st frame and every 20th after it charge one unit (Costs decision). */
const FRAMES_PER_UNIT = 20;
/** Units a create costs: the room and, from S3, `Quota`. */
export const CREATE_UNITS = 2;
/** A report bills the room and ReportInbox (Costs decision). */
export const REPORT_UNITS = 2;
/**
 * Reports one seat may file. Without it one seat could spend its chat's budget on ~195 reports and
 * fill ReportInbox's 500 for 30 days; per seat, so one seat can't use up the other's.
 */
export const REPORTS_PER_SEAT = 3;
/** The chat's budget is 400 units; the last 3 are kept for the end and the purge (Costs decision). */
export const UNIT_CAP = 397;
/**
 * Of those, work from people not seated may spend at most this many: a heavy chat's own 45 (22
 * upgrades, their 22 hellos, a lookup) and 10 more. Past it they are refused and the chat stays
 * open (owner, S2 review). 2 (create) + 55 + 340 (a heavy chat's seated frames and alarms) = 397,
 * so a stranger who spends the pool still can't push a heavy chat into `limit`.
 */
export const OUTSIDER_CAP = 55;
/** Live messages a chat may hold, and their stored bytes (Costs decision). */
const MAX_MESSAGES = 500;
const MAX_STORED_BYTES = 2 * 1024 * 1024;
/** Reads hide expired rows at once, so the sweep that frees their space runs at most hourly. */
const SWEEP_EVERY_MS = 3_600_000;
/** Sockets a room holds at once (Costs decision): two seats and room for reconnects. */
const MAX_SOCKETS = 8;
/** A socket that hasn't said hello in this long gives up its slot to a new one. */
const HELLO_GRACE_MS = 10_000;
/** Per-socket frames a minute, by kind (Costs decision). Counted in the attachment, on the room's clock. */
const PER_MINUTE = { send: 30, typing: 12, seen: 60, ping: 2, other: 10 } as const;
type Kind = keyof typeof PER_MINUTE;
const WINDOW_MS = 60_000;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/**
 * What a socket carries through hibernation. Never the chat code. `f` counts its frames, `at` is
 * when it was accepted, `w` starts its current minute and `n` counts that minute's frames by kind,
 * and `x` marks a socket the room has closed.
 */
type Attachment = {
  f: number;
  at: number;
  seat?: SeatLetter;
  pid?: string;
  w?: number;
  n?: Partial<Record<Kind, number>>;
  /** Set when the room closes the socket: its later frames are billed and charged, never served. */
  x?: 1;
  /**
   * The seat this socket proved at the upgrade, before its hello: its frames pay from the chat's
   * budget, not the outsider pool. Billing only; the hello still decides the seat.
   */
  p?: SeatLetter;
};
type Seated = Attachment & { seat: SeatLetter; pid: string };

type Frame = { id?: number; ev: string; data?: unknown };

/** TEST_HOOKS and TEST_LIMITS come only from `wrangler dev --var`; wrangler.jsonc never sets them (scripts/guards.mjs). */
type RoomEnv = Env & { TEST_HOOKS?: string; TEST_LIMITS?: string; TEST_METRICS?: string };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

async function sha256Hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

const iso = (ms: number) => new Date(ms).toISOString();
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_REGEX.test(v);

/** A frame's kind for the per-socket limits: null is a ping, undefined a frame that didn't parse. */
function kindOf(frame: Frame | null | undefined): Kind {
  if (frame === null) return "ping";
  if (frame === undefined) return "other";
  if (frame.ev === ChatEvents.SendMessage) return "send";
  if (frame.ev === ChatEvents.TypingStart || frame.ev === ChatEvents.TypingStop) return "typing";
  if (frame.ev === ChatEvents.MessageSeen) return "seen";
  return "other";
}

/** `{id?, ev, data}`, or undefined when the text isn't one. */
function parseFrame(message: string): Frame | undefined {
  try {
    const parsed: unknown = JSON.parse(message);
    if (!isObject(parsed) || typeof parsed.ev !== "string") return undefined;
    if (parsed.id !== undefined && (!Number.isSafeInteger(parsed.id) || (parsed.id as number) < 0)) return undefined;
    return parsed as Frame;
  } catch {
    return undefined;
  }
}

export class ChatRoom extends DurableObject<RoomEnv> {
  private readonly store: Store;
  /** TEST_HOOKS only: how far the room's clock runs ahead of real time. Always 0 in production. */
  private clock = 0;
  private readonly testing: boolean;
  /** TEST_HOOKS with TEST_METRICS "on" (C7 only): every invocation writes its count, which slows the room. */
  private readonly metered: boolean;

  constructor(ctx: DurableObjectState, env: RoomEnv) {
    super(ctx, env);
    this.store = new Store(ctx.storage);
    this.testing = env.TEST_HOOKS === "1";
    this.metered = this.testing && env.TEST_METRICS === "on";
    if (this.testing)
      ctx.blockConcurrencyWhile(async () => {
        this.clock = await this.store.testClock();
        if (!this.metered) return;
        await this.store.loadMetrics();
        await this.store.countInvocation("boots");
      });
  }

  /** TEST_METRICS only (C7): counts each invocation Cloudflare bills, and the rows it wrote. */
  private async meter<T>(kind: "fetch" | "ws" | "alarm", work: () => Promise<T>): Promise<T> {
    if (!this.metered) return work();
    try {
      return await work();
    } finally {
      await this.store.countInvocation(kind);
    }
  }

  private now(): number {
    return Date.now() + this.clock;
  }

  private graceMs(): number {
    return Number(this.env.SESSION_GRACE_SEC) * 1000;
  }

  /** `v` when it is a chat code that names this room, else null. */
  private async codeOf(v: unknown): Promise<string | null> {
    if (typeof v !== "string" || !CHAT_ID_REGEX.test(v)) return null;
    return this.env.ROOM.idFromName(await roomRef(v)).equals(this.ctx.id) ? v : null;
  }

  // ── Requests from the Worker ──────────────────────────────────────────────

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    // The test hook's own requests aren't counted.
    return path === "/__test" ? this.serve(request, path) : this.meter("fetch", () => this.serve(request, path));
  }

  private async serve(request: Request, path: string): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() === "websocket") return this.upgrade(request);
    const body: unknown = await request.json().catch(() => null);
    if (!isObject(body) || !(await this.codeOf(body.code))) return new Response(null, { status: 400 });
    if (path === "/create") return this.create(body);
    if (path === "/lookup") return this.lookup();
    if (path === "/block") return this.block(body);
    if (path === "/report") return this.report(body);
    if (path === "/knock") return this.knock(body);
    if (path === "/__test" && this.env.TEST_HOOKS === "1") return this.testHook(body);
    return new Response(null, { status: 404 });
  }

  private async create(body: Record<string, unknown>): Promise<Response> {
    const ttl = body.chatTtl as ChatTtlOption;
    const now = this.now();
    const endsAt = now + CHAT_LIFETIME_MS;
    const created = this.store.create({
      ttlOption: ttl,
      ttlSec: ttl === "session" ? 0 : CHAT_TTL_SEC[ttl],
      now,
      endsAt,
      units: CREATE_UNITS,
      // A session chat's grace starts now: if nobody ever connects, it ends like an abandoned one.
      absentSince: ttl === "session" ? now : null,
      participantId: String(body.deviceId),
      boxPk: String(body.boxPk),
      secretHash: String(body.seatSecretHash),
    });
    // The Worker picks another code on a collision.
    if (!created) return new Response(null, { status: 409 });
    await this.scheduleAlarm();
    return Response.json({ chatEndsAt: endsAt });
  }

  /** `unavailable` covers full, ended and wiped alike. A missing chat writes nothing; an ended one isn't charged. */
  private async lookup(): Promise<Response> {
    const chat = await this.current();
    if (!chat) return Response.json({ status: "not_found" } satisfies ChatAvailabilityResponseDto);
    const seats = this.store.seats();
    // A full chat answers without charging: its answer never changes, and charging it let anyone
    // with the code spend the outsider pool the seats' reconnects need (review W2).
    if (chat.state !== "open" || seats.length >= 2 || !seats.some((s) => s.creator === 1) || !this.admit(1))
      return Response.json({ status: "unavailable" } satisfies ChatAvailabilityResponseDto);
    const bundle = this.store.bundle();
    return Response.json({
      status: "waiting",
      ...(bundle ? { bundle: JSON.parse(bundle) } : {}),
    } satisfies ChatAvailabilityResponseDto);
  }

  /**
   * POST /v1/chats/block: the seat whose secret this is ends the chat for both ("frozen"). The
   * Worker has checked the secret's shape; here only an active seat's hash matches. Anyone else
   * gets the same 403, missing and ended chats included, so a code alone confirms nothing (as today).
   */
  private async block(body: Record<string, unknown>): Promise<Response> {
    const forbidden = () => Response.json({ code: "FORBIDDEN" }, { status: 403 });
    if ((await this.current())?.state !== "open") return forbidden();
    const hash = await sha256Hex(String(body.seatSecret));
    const seat = this.store.seats().find((s) => s.state === "active" && s.secret_hash === hash);
    // A seat pays from the chat's budget, anyone else from the outsider pool, both before the end
    // is written. Another request may have ended the chat during the hash; end() then refuses.
    if (!seat) {
      this.admit(1);
      return forbidden();
    }
    if (!(await this.pay(1)) || !(await this.end("frozen", seat.letter))) return forbidden();
    return Response.json({ ok: true }, { status: 201 });
  }

  /**
   * POST /v1/chats/reports: the room judges each item and hands the verdicts back to the Worker,
   * which seals and stores them; the room calls nothing and writes only its units. Who may report,
   * and the 403 for everyone else, are as for block. An item is verified only when the room still
   * holds it, the other seat sent it, and the disclosure matches what was stored (D14).
   */
  private async report(body: Record<string, unknown>): Promise<Response> {
    const forbidden = () => Response.json({ code: "FORBIDDEN" }, { status: 403 });
    if ((await this.current())?.state !== "open" || !Array.isArray(body.items)) return forbidden();
    const code = String(body.code);
    const hash = await sha256Hex(String(body.seatSecret));
    const seat = this.store.seats().find((s) => s.state === "active" && s.secret_hash === hash);
    if (!seat) {
      this.admit(1);
      return forbidden();
    }
    if (!this.store.takeReport(seat.letter, REPORTS_PER_SEAT)) return Response.json({ code: "RATE_LIMITED" }, { status: 429 });
    if (!(await this.pay(REPORT_UNITS))) return forbidden();
    const now = this.now();
    const items = (body.items as unknown[]).filter(isObject).map((item) => {
      const base = { envelopeId: String(item.envelopeId), plaintext: String(item.plaintext) };
      const row = this.store.message(base.envelopeId, now);
      if (!row) return { ...base, verified: false, senderSeat: "unknown" as const };
      const senderSeat = row.sender === seat.letter ? ("self" as const) : ("other" as const);
      return { ...base, verified: senderSeat === "other" && verifiedDisclosure(row.body, code, item), senderSeat };
    });
    return Response.json({ items });
  }

  /**
   * POST /v1/drops/knock (docs/plans/drops): the creator's seat vouches that this chat may knock
   * on one contact link. It must be open, its bundle published (the knock carries the invite),
   * seat 2 still free, and the chat must not have knocked before. Anyone else gets 403, as for
   * block; the room learns nothing about the link.
   */
  private async knock(body: Record<string, unknown>): Promise<Response> {
    const refuse = (code: string, status = 409) => Response.json({ code }, { status });
    if ((await this.current())?.state !== "open") return refuse("FORBIDDEN", 403);
    const hash = await sha256Hex(String(body.seatSecret));
    const seats = this.store.seats();
    const seat = seats.find((s) => s.state === "active" && s.creator === 1 && s.secret_hash === hash);
    if (!seat) {
      this.admit(1);
      return refuse("FORBIDDEN", 403);
    }
    if (seats.length >= 2) return refuse("CHAT_FULL");
    if (!this.store.bundle()) return refuse("NO_BUNDLE");
    if (!(await this.pay(1))) return refuse("FORBIDDEN", 403);
    if (!(await this.store.markKnocked())) return refuse("KNOCKED");
    return Response.json({ ok: true }, { status: 201 });
  }

  /**
   * Every upgrade is accepted, so the browser sees the room's close code. A missing chat gets
   * CHAT_NOT_FOUND and 4404, an ended one CHAT_ENDED and 4410; the client stops reconnecting. A
   * full room gets BUSY and 1008. A socket that offers an active seat's secret as a subprotocol
   * (SEAT_SUBPROTOCOL_PREFIX) pays from the chat's budget; any other from the outsider pool.
   */
  private async upgrade(request: Request): Promise<Response> {
    const offered = (request.headers.get("sec-websocket-protocol") ?? "").split(",").map((p) => p.trim());
    const secret = offered.find((p) => p.startsWith(SEAT_SUBPROTOCOL_PREFIX))?.slice(SEAT_SUBPROTOCOL_PREFIX.length);
    const hash = secret && SEAT_SECRET_REGEX.test(secret) ? await sha256Hex(secret) : null;
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server);
    const now = this.now();
    // Read after the hash, so a seat that left or a chat that ended meanwhile proves nothing.
    const proven = hash ? this.store.seats().find((s) => s.state === "active" && s.secret_hash === hash)?.letter : undefined;
    server.serializeAttachment({ f: 0, at: now, ...(proven ? { p: proven } : {}) } satisfies Attachment);
    const chat = await this.current(server);
    if (chat?.state !== "open") this.turnAway(server, chat);
    else if (proven ? !(await this.pay(1)) : !this.admit(1)) {
      // A seat over the chat's budget ended the chat, and end() closed this socket with it.
      if (!proven) this.overBudget(server);
    } else if (!this.makeRoom(server, now)) {
      this.sendError(server, "BUSY");
      this.shut(server, RoomCloseCode.Policy, "BUSY");
    }
    // A browser that offered subprotocols fails the handshake unless one is chosen.
    const headers = offered.includes(ROOM_SUBPROTOCOL) ? { "sec-websocket-protocol": ROOM_SUBPROTOCOL } : undefined;
    return new Response(null, { status: 101, webSocket: client, headers });
  }

  /**
   * Room for `ws`: fewer than MAX_SOCKETS others, or the oldest one that has had HELLO_GRACE_MS to
   * say hello and hasn't is closed for it. False when every other socket is seated or still new.
   */
  private makeRoom(ws: WebSocket, now: number): boolean {
    const others = this.ctx.getWebSockets().filter((s) => s !== ws && this.live(s));
    if (others.length < MAX_SOCKETS) return true;
    const oldest = this.silent(now, ws).sort((x, y) => this.attachment(x).at - this.attachment(y).at)[0];
    if (!oldest) return false;
    this.shut(oldest, RoomCloseCode.Policy, "NO_HELLO");
    return true;
  }

  /** Open sockets, but `except`, that were accepted HELLO_GRACE_MS ago or more and have no seat. */
  private silent(now: number, except?: WebSocket): WebSocket[] {
    return this.ctx.getWebSockets().filter((s) => {
      const a = this.attachment(s);
      return s !== except && this.live(s) && a.seat === undefined && a.at <= now - HELLO_GRACE_MS;
    });
  }

  // ── Time: settle, end, alarm ──────────────────────────────────────────────

  /** The chat, settled now; null when there is none. */
  private async current(keep?: WebSocket): Promise<ChatRow | null> {
    const chat = this.store.chat();
    return chat ? this.settle(chat, this.now(), keep) : null;
  }

  /** The chat if it is open after settling, else null: the caller refuses with CHAT_ENDED. */
  private async openChat(keep?: WebSocket): Promise<ChatRow | null> {
    const chat = await this.current(keep);
    return chat?.state === "open" ? chat : null;
  }

  /**
   * Ends an open chat whose time is up: at chatEndsAt ("expired"), or a session chat that nobody
   * has been seated in for the whole grace ("absent"). Returns the chat as it now stands.
   */
  private async settle(chat: ChatRow, now: number, keep?: WebSocket): Promise<ChatRow> {
    if (chat.state !== "open") return chat;
    let reason: ChatEndReason | null = null;
    if (now >= chat.ends_at) reason = "expired";
    else if (chat.absent_since !== null && now >= chat.absent_since + this.graceMs() && this.seated().length === 0)
      reason = "absent";
    if (!reason) return chat;
    await this.end(reason, null, keep);
    return this.store.chat() ?? chat;
  }

  /**
   * Ends the chat for everyone and keeps only the tombstone. Seated sockets hear chat:ended, the
   * rest CHAT_ENDED; all are closed with 4410 but `keep`, a socket whose hello is still answering.
   * False when the chat had already ended.
   */
  private async end(reason: ChatEndReason, by: SeatLetter | null, keep?: WebSocket): Promise<boolean> {
    if (!this.store.end(reason, by, this.now())) return false;
    const pid = by ? this.participantIds()[by] : undefined;
    const info: ChatEndedPayload = { reason, ...(pid ? { by: pid } : {}) };
    for (const s of this.ctx.getWebSockets()) {
      if (s === keep || !this.live(s)) continue;
      if (this.attachment(s).seat) this.sendEvent(s, ChatEvents.Ended, info);
      else this.sendEvent(s, ChatEvents.Error, { code: "CHAT_ENDED", ...info });
      this.detach(s);
      this.shut(s, RoomCloseCode.Ended, "CHAT_ENDED");
    }
    await this.scheduleAlarm();
    return true;
  }

  /** Charges a seat-less caller's work to the outsider pool. A refusal refuses the work, never ends the chat. */
  private admit(n: number): boolean {
    return this.store.spendOutsider(n, OUTSIDER_CAP, UNIT_CAP);
  }

  /**
   * Charges `n` units before the work they pay for. When the budget can't cover them, the chat
   * ends with reason `limit` and the work is refused.
   */
  private async pay(n: number): Promise<boolean> {
    if (this.store.spend(n, UNIT_CAP)) return true;
    await this.end("limit", null);
    return false;
  }

  /** Sets the room's one alarm to the earliest thing it has to do, in real time. */
  private async scheduleAlarm(): Promise<void> {
    const chat = this.store.chat();
    if (!chat) return;
    let at = chat.ends_at + TOMBSTONE_MS;
    if (chat.state === "open") {
      at = chat.ends_at;
      if (chat.absent_since !== null) at = Math.min(at, chat.absent_since + this.graceMs());
      const expiry = this.store.nextExpiry();
      if (expiry !== null) at = Math.min(at, Math.max(expiry, chat.swept_at + SWEEP_EVERY_MS));
    }
    const real = at - this.clock;
    if ((await this.store.getAlarm()) !== real) await this.store.setAlarm(real);
  }

  async alarm(): Promise<void> {
    return this.meter("alarm", () => this.onAlarm());
  }

  /**
   * An open chat pays a unit, settles, sweeps expired rows, closes sockets that never said hello
   * and sets the next alarm. An ended one only waits for its purge, which deletes everything, the
   * alarm included.
   */
  private async onAlarm(): Promise<void> {
    const chat = this.store.chat();
    if (!chat) return;
    const now = this.now();
    if (chat.state === "open") {
      if (!(await this.pay(1))) return;
      const settled = await this.settle(chat, now);
      if (settled.state === "open") {
        const expiry = this.store.nextExpiry();
        if (expiry !== null && expiry <= now) this.store.sweep(now);
        for (const s of this.silent(now)) this.shut(s, RoomCloseCode.Policy, "NO_HELLO");
        return this.scheduleAlarm();
      }
    }
    if (now >= chat.ends_at + TOMBSTONE_MS) return this.store.purge(this.metered);
    return this.scheduleAlarm();
  }

  /**
   * TEST_HOOKS only. `clock` moves the room's clock, `alarm` runs the alarm now (counted as one),
   * `state` reports both, and `metrics` reports what the room has cost (C7).
   */
  private async testHook(body: Record<string, unknown>): Promise<Response> {
    if (body.op === "metrics") return Response.json({ ...this.store.metrics(), databaseSize: this.store.databaseSize() });
    if (body.op === "clock" && Number.isSafeInteger(body.offsetMs)) {
      this.clock = body.offsetMs as number;
      await this.store.setTestClock(this.clock);
    } else if (body.op === "alarm") await this.alarm();
    else if (body.op !== "state") return new Response(null, { status: 400 });
    const alarm = await this.store.getAlarm();
    return Response.json({ alarmAt: alarm === null ? null : alarm + this.clock, now: this.now() });
  }

  // ── Socket frames ─────────────────────────────────────────────────────────

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    return this.meter("ws", () => this.onMessage(ws, message));
  }

  private async onMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Charged before the frame is looked at, so every frame Cloudflare bills is counted, even one
    // that is refused, and an eviction can only overcount (Costs decision).
    const att = this.attachment(ws);
    att.f += 1;
    ws.serializeAttachment(att);
    // A socket left on an ended or purged chat is closed at its next frame, unbilled.
    const chat = this.store.chat();
    if (chat?.state !== "open") return this.turnAway(ws, chat);
    if ((att.f - 1) % FRAMES_PER_UNIT === 0) {
      if (att.seat || att.p) {
        if (!(await this.pay(1))) return;
      } else if (!this.admit(1)) return this.overBudget(ws);
    }
    // A client may ignore the room's close and keep writing: its frames are billed, so they were
    // charged above, but a socket the room closed is never served again (S3 review).
    if (!this.live(ws)) return;
    if (typeof message !== "string") return this.cut(ws, RoomCloseCode.Policy, "text frames only");
    if (message.length > MAX_FRAME_CHARS) return this.cut(ws, 1009, "frame too large");

    // null is a ping, undefined a frame that doesn't parse.
    const frame = message === PING_FRAME ? null : parseFrame(message);
    // A socket says hello first: any other frame is refused and closes it (Costs decision).
    if (!att.seat && frame?.ev !== ChatEvents.ClientHello) {
      if (frame) this.refuse(ws, frame, "NOT_READY");
      else this.sendError(ws, "NOT_READY");
      return this.shut(ws, RoomCloseCode.Policy, "NOT_READY");
    }
    const verdict = this.limit(ws, kindOf(frame));
    if (verdict !== "ok") {
      if (frame) this.refuse(ws, frame, "RATE_LIMITED");
      else this.sendError(ws, "RATE_LIMITED");
      // Frames that reach the room are billed even when refused, so a socket that keeps going is
      // cut off; its reconnects meet the per-IP limit and the outsider pool (Costs decision).
      if (verdict === "close") await this.cut(ws, RoomCloseCode.Policy, "RATE_LIMITED");
      return;
    }
    if (frame === null) return ws.send(PONG_FRAME);
    if (frame === undefined) return this.sendError(ws, "BAD_PAYLOAD");

    if (frame.ev === ChatEvents.ClientHello) return this.hello(ws, frame);
    const seat = this.attachment(ws);
    if (!seat.seat || !seat.pid) return this.refuse(ws, frame, "NOT_READY");
    const me = seat as Seated;
    switch (frame.ev) {
      case ChatEvents.SendMessage:
        return this.send(ws, me, frame);
      case ChatEvents.PrekeyBundlePublish:
        return this.publishBundle(ws, me, frame);
      case ChatEvents.DeleteMessage:
        return this.deleteMessage(ws, me, frame);
      case ChatEvents.MessageBurn:
        return this.burn(ws, me, frame);
      case ChatEvents.Leave:
        return this.leave(ws, me, frame);
      case ChatEvents.PanicWipe:
        return this.wipe(ws, me, frame);
      case ChatEvents.TypingStart:
      case ChatEvents.TypingStop:
        return this.typing(ws, me, frame);
      case ChatEvents.MessageSeen:
        return this.seen(ws, frame);
      default:
        // set_nickname included: nicknames travel inside E2EE now, never through the server.
        return this.refuse(ws, frame, "BAD_PAYLOAD");
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    // Answer the peer's Close frame (durable-objects/best-practices/websockets); without it the
    // client waits out its close timeout, which is what made a closed seat look present.
    const sendable = code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code);
    if (sendable) ws.close(code, reason);
    else ws.close();
    const att = this.attachment(ws);
    if (!att.seat || !att.pid) return;
    if (this.socketsOf(att.seat, ws).length > 0) return;
    this.broadcast(ws, ChatEvents.Presence, { participantId: att.pid, online: false });
    await this.noteAbsence(ws);
  }

  /** A session chat whose last seated socket just went starts its grace; the alarm ends it after. */
  private async noteAbsence(except?: WebSocket): Promise<void> {
    if (this.seated(except).length > 0) return;
    const chat = this.store.chat();
    if (!chat || chat.state !== "open" || chat.ttl_option !== "session" || chat.absent_since !== null) return;
    this.store.setAbsentSince(this.now());
    await this.scheduleAlarm();
  }

  // ── Hello ─────────────────────────────────────────────────────────────────

  /**
   * Acked with ClientHelloAck. Order: protocol, payload, code, chat, seat; nothing is written
   * before the seat check passes. Refusals keep the socket.
   */
  private async hello(ws: WebSocket, frame: Frame): Promise<void> {
    const reply = (r: ClientHelloAck) => this.ack(ws, frame, r);
    if (this.attachment(ws).seat) return reply({ ok: false, code: "BAD_PAYLOAD" });
    const d = frame.data;
    if (!isObject(d) || d.e2eeProtocol !== E2EE_PROTOCOL) return reply({ ok: false, code: "CLIENT_OUTDATED" });
    const dev = d.e2eeDevice;
    if (
      (d.intent !== "claim" && d.intent !== "rejoin") ||
      typeof d.seatSecret !== "string" ||
      !SEAT_SECRET_REGEX.test(d.seatSecret) ||
      !isObject(dev) ||
      typeof dev.deviceId !== "string" ||
      !PARTICIPANT_ID_REGEX.test(dev.deviceId) ||
      typeof dev.boxPk !== "string" ||
      !BOX_PK_REGEX.test(dev.boxPk)
    )
      return reply({ ok: false, code: "BAD_PAYLOAD" });
    const code = await this.codeOf(d.chatId);
    if (!code) return reply({ ok: false, code: "CHAT_NOT_FOUND" });
    const chat = await this.current(ws);
    if (chat?.state !== "open") {
      reply(chat ? { ok: false, code: "CHAT_ENDED", ...this.endInfo(chat) } : { ok: false, code: "CHAT_NOT_FOUND" });
      return this.turnAway(ws, chat, false);
    }

    const pid = dev.deviceId;
    const secretHash = await sha256Hex(d.seatSecret);
    // A wipe, block or leave may have ended the chat during the hash: claim nothing in a tombstone.
    const after = this.store.chat();
    if (after?.state !== "open") {
      reply(after ? { ok: false, code: "CHAT_ENDED", ...this.endInfo(after) } : { ok: false, code: "CHAT_NOT_FOUND" });
      return this.turnAway(ws, after, false);
    }
    const seats = this.store.seats();
    const mine = seats.find((s) => s.participant_id === pid);
    let claimed = false;
    let letter: SeatLetter;
    if (mine) {
      // Digests are compared, so timing reveals nothing about the secret.
      if (mine.state !== "active" || mine.secret_hash !== secretHash) return reply({ ok: false, code: "NOT_SEATED" });
      if (mine.box_pk !== dev.boxPk) return reply({ ok: false, code: "SEAT_MISMATCH" });
      letter = mine.letter;
    } else {
      // Only "claim" may take a free seat (P-B5), and left seats still count toward two (D2).
      if (d.intent !== "claim") return reply({ ok: false, code: "NOT_SEATED" });
      if (seats.length >= 2) return reply({ ok: false, code: "CHAT_FULL" });
      letter = seats.some((s) => s.letter === "a") ? "b" : "a";
      this.store.claimSeat(letter, pid, dev.boxPk, secretHash, this.now());
      claimed = true;
    }

    const wasOnline = this.socketsOf(letter, ws).length > 0;
    // Read again: frames that arrived during the awaits above have counted themselves since, and
    // the room may have closed this socket meanwhile (evicted it, or ended the chat).
    if (!this.live(ws)) return;
    const att = this.attachment(ws);
    att.seat = letter;
    att.pid = pid;
    ws.serializeAttachment(att);
    // Someone is here, so a session chat's grace stops.
    this.store.setAbsentSince(null);
    // One live socket per seat (B1): an older one, such as another tab, is told and closed.
    for (const old of this.socketsOf(letter, ws)) {
      this.sendEvent(old, ChatEvents.SeatMoved, {});
      this.detach(old);
      this.shut(old, RoomCloseCode.SeatMoved, "SEAT_MOVED");
    }

    const roster = this.roster();
    const self = roster.find((p) => p.participantId === pid)!;
    reply({
      ok: true,
      self,
      roster,
      sync: this.sync(code, this.now()),
      chatTtl: chat.ttl_option as ChatTtlOption,
      chatEndsAt: chat.ends_at,
    });
    if (claimed) this.broadcast(ws, ChatEvents.ParticipantJoined, { chatId: code, participant: self });
    else if (!wasOnline) this.broadcast(ws, ChatEvents.Presence, { participantId: pid, online: true });
  }

  // ── Messages ──────────────────────────────────────────────────────────────

  private async send(ws: WebSocket, att: Seated, frame: Frame): Promise<void> {
    const reply = (r: SendMessageAck) => this.ack(ws, frame, r);
    const d = frame.data;
    if (
      !isObject(d) ||
      d.bodyType !== "e2ee" ||
      typeof d.body !== "string" ||
      d.body.length === 0 ||
      (d.clientMessageId !== undefined && !isUuid(d.clientMessageId)) ||
      (d.burnAfterReading !== undefined && typeof d.burnAfterReading !== "boolean")
    )
      return reply({ ok: false, code: "BAD_PAYLOAD" });
    const code = await this.codeOf(d.chatId);
    if (!code) return reply({ ok: false, code: "BAD_CHAT_CONTEXT" });
    const chat = await this.openChat();
    if (!chat) return reply({ ok: false, code: "CHAT_ENDED" });
    const now = this.now();

    // A lone seat has no one to write to: nothing is stored (ZSEC-1).
    const recipient = this.store.seats().find((s) => s.letter !== att.seat);
    if (!recipient) return reply({ ok: false, code: "NOT_READY" });
    const message = acceptableBody(d.body, code, att.pid, recipient.participant_id);
    if (!message) return reply({ ok: false, code: "BAD_PAYLOAD" });

    const clientId = (d.clientMessageId as string | undefined) ?? null;
    // A resend stores nothing and gets the first copy's ids (COR-7).
    const dup = clientId ? this.store.sent(att.seat, clientId) : null;
    if (dup) return reply(this.sentAck(dup, now));

    // The caps count what is stored: live rows, and their bodies without conversationId.
    const body = strippedBody(message);
    const live = this.store.liveTotals(now);
    if (live.count >= MAX_MESSAGES || live.bytes + new TextEncoder().encode(body).byteLength > MAX_STORED_BYTES)
      return reply({ ok: false, code: "CHAT_STORAGE_FULL" });

    const expiresAt = chat.ttl_sec > 0 ? Math.min(now + chat.ttl_sec * 1000, chat.ends_at) : chat.ends_at;
    const row: MessageRow = {
      id: crypto.randomUUID(),
      client_id: clientId,
      sender: att.seat,
      body,
      created_at: now,
      expires_at: expiresAt,
      burn: d.burnAfterReading === true ? 1 : 0,
    };
    this.store.putMessage(row);
    // A message that outlives the chat goes with it; only an earlier expiry needs the sweep.
    if (expiresAt < chat.ends_at) await this.scheduleAlarm();
    // The other seat gets the exact bytes that were sent.
    this.broadcast(ws, ChatEvents.MessageCreated, this.envelope(row, code, att.pid, d.body));
    reply(this.sentAck(row, now));
  }

  private sentAck(row: MessageRow, now: number): SendMessageAck {
    return { ok: true, messageId: row.id, createdAt: iso(row.created_at), expiresAt: iso(row.expires_at), serverNow: now };
  }

  /**
   * Only the sender's seat may delete a message. No delete token is stored, so one sent is
   * ignored: a seat is already proven by its secret. Both seats hear the delete.
   */
  private async deleteMessage(ws: WebSocket, att: Seated, frame: Frame): Promise<void> {
    const d = frame.data;
    if (!isObject(d) || !isUuid(d.messageId)) return this.refuse(ws, frame, "BAD_PAYLOAD");
    const code = await this.codeOf(d.chatId);
    if (!code) return this.refuse(ws, frame, "BAD_CHAT_CONTEXT");
    if (!(await this.openChat())) return this.refuse(ws, frame, "CHAT_ENDED");
    const now = this.now();
    const row = this.store.message(d.messageId, now);
    if (!row || row.sender !== att.seat) return this.refuse(ws, frame, "FORBIDDEN");
    this.store.deleteMessage(row.id);
    this.ack(ws, frame, { ok: true });
    this.announceDelete(row.id, code, att.pid, now);
  }

  /**
   * View once: the recipient's client burns a message it rendered. Anything else (the sender, a
   * message that isn't view-once, one already gone) is a quiet ok, as today.
   */
  private async burn(ws: WebSocket, att: Seated, frame: Frame): Promise<void> {
    const d = frame.data;
    if (!isObject(d) || !isUuid(d.messageId)) return this.refuse(ws, frame, "BAD_PAYLOAD");
    const code = await this.codeOf(d.chatId);
    if (!code) return this.refuse(ws, frame, "BAD_CHAT_CONTEXT");
    if (!(await this.openChat())) return this.refuse(ws, frame, "CHAT_ENDED");
    const now = this.now();
    const row = this.store.message(d.messageId, now);
    const burns = row !== null && row.burn === 1 && row.sender !== att.seat;
    if (burns) this.store.deleteMessage(row.id);
    this.ack(ws, frame, { ok: true });
    if (burns) this.announceDelete(row.id, code, att.pid, now);
  }

  private announceDelete(messageId: string, chatId: string, requester: string, now: number): void {
    const data: DeleteEnvelope = { messageId, chatId, requesterDeviceId: requester, deletedAt: iso(now) };
    this.broadcast(undefined, ChatEvents.MessageDeleted, data);
  }

  // ── Leaving and ending ────────────────────────────────────────────────────

  /**
   * The seat is gone for good (D2). The other seat hears participant_left and the leaver's
   * socket closes with 1000; when no active seat is left, the chat ends ("left", by the leaver).
   */
  private async leave(ws: WebSocket, att: Seated, frame: Frame): Promise<void> {
    const d = frame.data;
    if (!isObject(d)) return this.refuse(ws, frame, "BAD_PAYLOAD");
    if (!(await this.codeOf(d.chatId))) return this.refuse(ws, frame, "BAD_CHAT_CONTEXT");
    if (!(await this.openChat())) return this.refuse(ws, frame, "CHAT_ENDED");
    this.store.leaveSeat(att.seat);
    this.ack(ws, frame, { ok: true });
    if (!this.store.seats().some((s) => s.state === "active")) {
      await this.end("left", att.seat);
      return;
    }
    for (const s of this.socketsOf(att.seat)) {
      this.detach(s);
      this.shut(s, 1000, "LEFT");
    }
    this.broadcast(undefined, ChatEvents.ParticipantLeft, { participantId: att.pid });
    await this.noteAbsence();
  }

  /** Panic wipe: ends the chat for both seats ("wiped"); every message goes with it. */
  private async wipe(ws: WebSocket, att: Seated, frame: Frame): Promise<void> {
    const d = frame.data;
    if (!isObject(d)) return this.refuse(ws, frame, "BAD_PAYLOAD");
    if (!(await this.codeOf(d.chatId))) return this.refuse(ws, frame, "BAD_CHAT_CONTEXT");
    if (!(await this.openChat())) return this.refuse(ws, frame, "CHAT_ENDED");
    this.ack(ws, frame, { ok: true });
    await this.end("wiped", att.seat);
  }

  // ── Relays: never stored ──────────────────────────────────────────────────

  private async typing(ws: WebSocket, att: Seated, frame: Frame): Promise<void> {
    const d = frame.data;
    if (!isObject(d) || d.participantId !== att.pid) return this.refuse(ws, frame, "BAD_PAYLOAD");
    const code = await this.codeOf(d.chatId);
    if (!code) return this.refuse(ws, frame, "BAD_CHAT_CONTEXT");
    if (!(await this.openChat())) return this.refuse(ws, frame, "CHAT_ENDED");
    this.broadcast(ws, frame.ev, { chatId: code, participantId: att.pid });
  }

  private async seen(ws: WebSocket, frame: Frame): Promise<void> {
    const d = frame.data;
    if (!isObject(d) || !isUuid(d.messageId) || typeof d.seenAt !== "string" || !ISO_REGEX.test(d.seenAt))
      return this.refuse(ws, frame, "BAD_PAYLOAD");
    const code = await this.codeOf(d.chatId);
    if (!code) return this.refuse(ws, frame, "BAD_CHAT_CONTEXT");
    if (!(await this.openChat())) return this.refuse(ws, frame, "CHAT_ENDED");
    this.broadcast(ws, ChatEvents.MessageSeen, { chatId: code, messageId: d.messageId, seenAt: d.seenAt });
  }

  /**
   * The creator's bundle (SPEC §5.2): only the creator's seat publishes, the bundle must carry the
   * seat's device and box key, and the first publish wins; an identical republish is acked ok.
   */
  private async publishBundle(ws: WebSocket, att: Seated, frame: Frame): Promise<void> {
    const d = frame.data;
    if (!isObject(d) || d.v !== 3 || d.participantId !== att.pid) return this.refuse(ws, frame, "BAD_PAYLOAD");
    if (!(await this.codeOf(d.chatId))) return this.refuse(ws, frame, "BAD_PAYLOAD");
    if (!(await this.openChat())) return this.refuse(ws, frame, "CHAT_ENDED");
    const seat = this.store.seats().find((s) => s.letter === att.seat);
    if (!seat || seat.creator !== 1) return this.refuse(ws, frame, "FORBIDDEN");
    const bundle = seatBundle(d.bundle, seat.participant_id, seat.box_pk);
    if (!bundle) return this.refuse(ws, frame, "BAD_PAYLOAD");
    const json = canonical(bundle);
    const stored = this.store.bundle();
    if (stored === null) this.store.putBundle(json);
    else if (stored !== json) return this.refuse(ws, frame, "BAD_PAYLOAD");
    this.ack(ws, frame, { ok: true });
  }

  // ── Views ─────────────────────────────────────────────────────────────────

  /** Every live id, and the newest SYNC_MAX_MESSAGES envelopes, oldest first (P-A5). */
  private sync(code: string, now: number): SyncPayload {
    const rows = this.store.liveMessages(now);
    const pids = this.participantIds();
    return {
      ids: rows.map((r) => r.id),
      messages: rows
        .slice(-SYNC_MAX_MESSAGES)
        .map((r) => this.envelope(r, code, pids[r.sender] ?? "", restoredBody(r.body, code))),
      serverNow: now,
    };
  }

  private envelope(r: MessageRow, code: string, senderPid: string, body: string): MessageEnvelope {
    return {
      messageId: r.id,
      chatId: code,
      senderDeviceId: senderPid,
      createdAt: iso(r.created_at),
      expiresAt: iso(r.expires_at),
      bodyType: "e2ee",
      body,
      ...(r.client_id ? { clientMessageId: r.client_id } : {}),
      ...(r.burn === 1 ? { burnAfterReading: true } : {}),
    };
  }

  private participantIds(): Partial<Record<SeatLetter, string>> {
    return Object.fromEntries(this.store.seats().map((s) => [s.letter, s.participant_id]));
  }

  private roster(): ChatParticipantPayload[] {
    return this.store.seats().map((s: SeatRow) => ({
      participantId: s.participant_id,
      state: s.state,
      online: this.socketsOf(s.letter).length > 0,
    }));
  }

  private endInfo(chat: ChatRow): { reason: ChatEndReason; by?: string } {
    const reason = (chat.end_reason ?? "expired") as ChatEndReason;
    const by = chat.ended_by ? this.participantIds()[chat.ended_by] : undefined;
    return { reason, ...(by ? { by } : {}) };
  }

  // ── Socket helpers ────────────────────────────────────────────────────────

  /**
   * Closes a socket whose chat is missing (4404) or ended (4410), saying which first unless the
   * caller already has. The client stops reconnecting on either code.
   */
  private turnAway(ws: WebSocket, chat: ChatRow | null, tell = true): void {
    if (!this.live(ws)) return;
    if (!chat) {
      if (tell) this.sendError(ws, "CHAT_NOT_FOUND");
      return this.shut(ws, RoomCloseCode.NotFound, "CHAT_NOT_FOUND");
    }
    if (tell) this.sendEvent(ws, ChatEvents.Error, { code: "CHAT_ENDED", ...this.endInfo(chat) });
    this.shut(ws, RoomCloseCode.Ended, "CHAT_ENDED");
  }

  /** The outsider pool is spent: this seat-less socket is refused and closed; the chat goes on. */
  private overBudget(ws: WebSocket): void {
    this.sendError(ws, "RATE_LIMITED");
    this.shut(ws, RoomCloseCode.Policy, "RATE_LIMITED");
  }

  private attachment(ws: WebSocket): Attachment {
    const a = ws.deserializeAttachment() as Attachment | null;
    return a && typeof a.f === "number" ? a : { f: 0, at: 0 };
  }

  /**
   * Counts a frame against its socket's limit for this minute: "refuse" once past it, "close" past
   * twice it. The counts live in the attachment, so they hold through hibernation.
   */
  private limit(ws: WebSocket, kind: Kind): "ok" | "refuse" | "close" {
    if (this.testing && this.env.TEST_LIMITS === "off") return "ok";
    const a = this.attachment(ws);
    const now = this.now();
    if (a.w === undefined || now - a.w >= WINDOW_MS) {
      a.w = now;
      a.n = {};
    }
    const n = (a.n![kind] ?? 0) + 1;
    a.n![kind] = n;
    ws.serializeAttachment(a);
    return n <= PER_MINUTE[kind] ? "ok" : n <= 2 * PER_MINUTE[kind] ? "refuse" : "close";
  }

  /** Open, and not closed by the room. A socket stays OPEN here until its client answers the close. */
  private live(ws: WebSocket): boolean {
    return ws.readyState === WebSocket.OPEN && !this.attachment(ws).x;
  }

  /**
   * Closes a socket and marks it, so its later frames are never served, even if the client ignores
   * the close. Its seat is forgotten too: callers that close a seat's socket say so themselves.
   */
  private shut(ws: WebSocket, code: number, reason: string): void {
    if (!this.live(ws)) return;
    const { seat: _seat, pid: _pid, ...rest } = this.attachment(ws);
    ws.serializeAttachment({ ...rest, x: 1 } satisfies Attachment);
    ws.close(code, reason);
  }

  /**
   * shut() for a socket that broke a rule and may be seated: when it was its seat's last live
   * socket, the other seat hears it go offline now, and a session chat's grace starts, without
   * waiting for a client that may never answer the close.
   */
  private async cut(ws: WebSocket, code: number, reason: string): Promise<void> {
    const { seat, pid } = this.attachment(ws);
    this.shut(ws, code, reason);
    if (!seat || !pid || this.socketsOf(seat).length > 0) return;
    this.broadcast(undefined, ChatEvents.Presence, { participantId: pid, online: false });
    await this.noteAbsence();
  }

  /** Forgets a socket's seat before closing it, so its close is not a presence change. */
  private detach(ws: WebSocket): void {
    const { seat: _seat, pid: _pid, ...rest } = this.attachment(ws);
    ws.serializeAttachment(rest satisfies Attachment);
  }

  /** Open, seated sockets of one seat, other than `except`. */
  private socketsOf(letter: SeatLetter, except?: WebSocket): WebSocket[] {
    return this.seated(except).filter((s) => this.attachment(s).seat === letter);
  }

  /** Open, seated sockets, other than `except`. */
  private seated(except?: WebSocket): WebSocket[] {
    return this.ctx
      .getWebSockets()
      .filter((s) => s !== except && this.live(s) && this.attachment(s).seat !== undefined);
  }

  /** To every seated socket but `except`. */
  private broadcast(except: WebSocket | undefined, ev: string, data: unknown): void {
    for (const s of this.seated(except)) this.sendEvent(s, ev, data);
  }

  /** A socket closed mid-handler (the chat ended under it) is skipped, not thrown at. */
  private sendEvent(ws: WebSocket, ev: string, data: unknown): void {
    if (this.live(ws)) ws.send(JSON.stringify({ ev, data }));
  }

  private sendError(ws: WebSocket, code: ChatErrorCode): void {
    this.sendEvent(ws, ChatEvents.Error, { code });
  }

  private ack(ws: WebSocket, frame: Frame, data: unknown): void {
    if (frame.id === undefined || !this.live(ws)) return;
    ws.send(JSON.stringify({ id: frame.id, ev: ACK_EVENT, data }));
  }

  /** Through the frame's ack when it wants one, else as a chat:error. */
  private refuse(ws: WebSocket, frame: Frame, code: ChatErrorCode): void {
    if (frame.id !== undefined) return this.ack(ws, frame, { ok: false, code } satisfies AckError);
    this.sendError(ws, code);
  }
}
