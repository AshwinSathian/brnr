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
  RoomCloseCode,
  SEAT_SECRET_REGEX,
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
import { acceptableBody, canonical, restoredBody, seatBundle, strippedBody } from "./e2ee";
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

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** What a socket carries through hibernation. Never the chat code. */
type Attachment = { f: number; seat?: SeatLetter; pid?: string };
type Seated = Required<Attachment>;

type Frame = { id?: number; ev: string; data?: unknown };

/** TEST_HOOKS comes only from `wrangler dev --var`; wrangler.jsonc never sets it (scripts/guards.mjs). */
type RoomEnv = Env & { TEST_HOOKS?: string };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

async function sha256Hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

const iso = (ms: number) => new Date(ms).toISOString();
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_REGEX.test(v);

export class ChatRoom extends DurableObject<RoomEnv> {
  private readonly store: Store;
  /** TEST_HOOKS only: how far the room's clock runs ahead of real time. Always 0 in production. */
  private clock = 0;

  constructor(ctx: DurableObjectState, env: RoomEnv) {
    super(ctx, env);
    this.store = new Store(ctx.storage);
    if (env.TEST_HOOKS === "1") ctx.blockConcurrencyWhile(async () => void (this.clock = await this.store.testClock()));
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
    if (request.headers.get("upgrade")?.toLowerCase() === "websocket") return this.upgrade();
    const path = new URL(request.url).pathname;
    const body: unknown = await request.json().catch(() => null);
    if (!isObject(body) || !(await this.codeOf(body.code))) return new Response(null, { status: 400 });
    if (path === "/create") return this.create(body);
    if (path === "/lookup") return this.lookup();
    if (path === "/block") return this.block(body);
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
    if (chat.state !== "open" || !this.admit(1) || seats.length >= 2 || !seats.some((s) => s.creator === 1))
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
   * Every upgrade is accepted, so the browser sees the room's close code. A missing chat gets
   * CHAT_NOT_FOUND and 4404, an ended one CHAT_ENDED and 4410; the client stops reconnecting.
   */
  private async upgrade(): Promise<Response> {
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ f: 0 } satisfies Attachment);
    const chat = await this.current(server);
    if (chat?.state !== "open") this.turnAway(server, chat);
    else if (!this.admit(1)) this.overBudget(server);
    return new Response(null, { status: 101, webSocket: client });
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
      if (s === keep || s.readyState !== WebSocket.OPEN) continue;
      if (this.attachment(s).seat) this.sendEvent(s, ChatEvents.Ended, info);
      else this.sendEvent(s, ChatEvents.Error, { code: "CHAT_ENDED", ...info });
      this.detach(s);
      s.close(RoomCloseCode.Ended, "CHAT_ENDED");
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

  /**
   * An open chat pays a unit, settles, sweeps expired rows and sets the next alarm. An ended one
   * only waits for its purge, which deletes everything, the alarm included.
   */
  async alarm(): Promise<void> {
    const chat = this.store.chat();
    if (!chat) return;
    const now = this.now();
    if (chat.state === "open") {
      if (!(await this.pay(1))) return;
      const settled = await this.settle(chat, now);
      if (settled.state === "open") {
        const expiry = this.store.nextExpiry();
        if (expiry !== null && expiry <= now) this.store.sweep(now);
        return this.scheduleAlarm();
      }
    }
    if (now >= chat.ends_at + TOMBSTONE_MS) return this.store.purge();
    return this.scheduleAlarm();
  }

  /** TEST_HOOKS only. `clock` moves the room's clock, `alarm` runs the alarm now, `state` reports both. */
  private async testHook(body: Record<string, unknown>): Promise<Response> {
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
    // Charged before the frame is looked at, so every frame Cloudflare bills is counted, even one
    // that is refused, and an eviction can only overcount (Costs decision).
    const att = this.attachment(ws);
    att.f += 1;
    ws.serializeAttachment(att);
    // A socket left on an ended or purged chat is closed at its next frame, unbilled.
    const chat = this.store.chat();
    if (chat?.state !== "open") return this.turnAway(ws, chat);
    if ((att.f - 1) % FRAMES_PER_UNIT === 0) {
      if (att.seat) {
        if (!(await this.pay(1))) return;
      } else if (!this.admit(1)) return this.overBudget(ws);
    }
    if (typeof message !== "string") return ws.close(RoomCloseCode.Policy, "text frames only");
    if (message.length > MAX_FRAME_CHARS) return ws.close(1009, "frame too large");

    if (message === PING_FRAME) return ws.send(PONG_FRAME);
    let frame: Frame;
    try {
      const parsed: unknown = JSON.parse(message);
      if (!isObject(parsed) || typeof parsed.ev !== "string") throw new Error("not a frame");
      if (parsed.id !== undefined && (!Number.isSafeInteger(parsed.id) || (parsed.id as number) < 0))
        throw new Error("bad id");
      frame = parsed as Frame;
    } catch {
      return this.sendError(ws, "BAD_PAYLOAD");
    }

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
    // Read again: frames that arrived during the awaits above have counted themselves since.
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
      old.close(RoomCloseCode.SeatMoved, "SEAT_MOVED");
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
      s.close(1000, "LEFT");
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
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!chat) {
      if (tell) this.sendError(ws, "CHAT_NOT_FOUND");
      return ws.close(RoomCloseCode.NotFound, "CHAT_NOT_FOUND");
    }
    if (tell) this.sendEvent(ws, ChatEvents.Error, { code: "CHAT_ENDED", ...this.endInfo(chat) });
    ws.close(RoomCloseCode.Ended, "CHAT_ENDED");
  }

  /** The outsider pool is spent: this seat-less socket is refused and closed; the chat goes on. */
  private overBudget(ws: WebSocket): void {
    this.sendError(ws, "RATE_LIMITED");
    ws.close(RoomCloseCode.Policy, "RATE_LIMITED");
  }

  private attachment(ws: WebSocket): Attachment {
    const a = ws.deserializeAttachment() as Attachment | null;
    return a && typeof a.f === "number" ? a : { f: 0 };
  }

  /** Forgets a socket's seat before closing it, so its close is not a presence change. */
  private detach(ws: WebSocket): void {
    const a = this.attachment(ws);
    ws.serializeAttachment({ f: a.f } satisfies Attachment);
  }

  /** Open, seated sockets of one seat, other than `except`. */
  private socketsOf(letter: SeatLetter, except?: WebSocket): WebSocket[] {
    return this.seated(except).filter((s) => this.attachment(s).seat === letter);
  }

  /** Open, seated sockets, other than `except`. */
  private seated(except?: WebSocket): WebSocket[] {
    return this.ctx
      .getWebSockets()
      .filter((s) => s !== except && s.readyState === WebSocket.OPEN && this.attachment(s).seat !== undefined);
  }

  /** To every seated socket but `except`. */
  private broadcast(except: WebSocket | undefined, ev: string, data: unknown): void {
    for (const s of this.seated(except)) this.sendEvent(s, ev, data);
  }

  /** A socket closed mid-handler (the chat ended under it) is skipped, not thrown at. */
  private sendEvent(ws: WebSocket, ev: string, data: unknown): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ ev, data }));
  }

  private sendError(ws: WebSocket, code: ChatErrorCode): void {
    this.sendEvent(ws, ChatEvents.Error, { code });
  }

  private ack(ws: WebSocket, frame: Frame, data: unknown): void {
    if (frame.id === undefined || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ id: frame.id, ev: ACK_EVENT, data }));
  }

  /** Through the frame's ack when it wants one, else as a chat:error. */
  private refuse(ws: WebSocket, frame: Frame, code: ChatErrorCode): void {
    if (frame.id !== undefined) return this.ack(ws, frame, { ok: false, code } satisfies AckError);
    this.sendError(ws, code);
  }
}
