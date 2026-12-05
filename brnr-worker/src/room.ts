/**
 * One chat: a SQLite-backed Durable Object with hibernatable sockets (cf-backend plan). The room
 * never calls out: no fetch, no stub, no timer, no waitUntil (scripts/guards.mjs). It is named by
 * roomRef(code) and stores no code; a frame's code is checked by deriving the room it names.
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
  type ChatErrorCode,
  type ChatParticipantPayload,
  type ChatTtlOption,
  type ClientHelloAck,
  type MessageEnvelope,
  type SendMessageAck,
  type SyncPayload,
} from "@brnr/contracts";
import { acceptableBody, canonical, restoredBody, seatBundle, strippedBody } from "./e2ee";
import { Store, type ChatRow, type MessageRow, type SeatLetter, type SeatRow } from "./store";

/** Every chat ends 24 h after it was created, whatever its message timer (D6). */
export const CHAT_LIFETIME_MS = 86_400_000;
/** Sync sends at most this many envelopes; `ids` lists every live one. */
const SYNC_MAX_MESSAGES = 200;
/** A frame this long is refused by closing the socket: a 16 KiB body, JSON-escaped, fits well under it. */
export const MAX_FRAME_CHARS = 48 * 1024;
/** A socket's 1st frame and every 20th after it charge one unit (Costs decision). */
const FRAMES_PER_UNIT = 20;
/** Units a create costs: the room and, from S3, `Quota`. */
export const CREATE_UNITS = 2;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a socket carries through hibernation. Never the chat code. */
type Attachment = { f: number; seat?: SeatLetter; pid?: string };

type Frame = { id?: number; ev: string; data?: unknown };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

async function sha256Hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

const iso = (ms: number) => new Date(ms).toISOString();

export class ChatRoom extends DurableObject<Env> {
  private readonly store: Store;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new Store(ctx.storage);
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
    return new Response(null, { status: 404 });
  }

  private create(body: Record<string, unknown>): Response {
    const ttl = body.chatTtl as ChatTtlOption;
    const now = Date.now();
    const endsAt = now + CHAT_LIFETIME_MS;
    const created = this.store.create({
      ttlOption: ttl,
      ttlSec: ttl === "session" ? 0 : CHAT_TTL_SEC[ttl],
      now,
      endsAt,
      units: CREATE_UNITS,
      participantId: String(body.deviceId),
      boxPk: String(body.boxPk),
      secretHash: String(body.seatSecretHash),
    });
    // The Worker picks another code on a collision.
    if (!created) return new Response(null, { status: 409 });
    return Response.json({ chatEndsAt: endsAt });
  }

  /** `unavailable` covers full, ended and wiped alike. A missing chat writes nothing. */
  private lookup(): Response {
    const chat = this.store.chat();
    if (!chat) return Response.json({ status: "not_found" } satisfies ChatAvailabilityResponseDto);
    this.store.charge(1);
    const seats = this.store.seats();
    if (!this.isOpen(chat) || seats.length >= 2 || !seats.some((s) => s.creator === 1))
      return Response.json({ status: "unavailable" } satisfies ChatAvailabilityResponseDto);
    const bundle = this.store.bundle();
    return Response.json({
      status: "waiting",
      ...(bundle ? { bundle: JSON.parse(bundle) } : {}),
    } satisfies ChatAvailabilityResponseDto);
  }

  /**
   * Every upgrade is accepted, so the browser sees the room's close code. A missing chat gets
   * CHAT_NOT_FOUND and 4404, an ended one CHAT_ENDED and 4410; the client stops reconnecting.
   */
  private upgrade(): Response {
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server);
    const chat = this.store.chat();
    if (!chat) {
      this.sendError(server, "CHAT_NOT_FOUND");
      server.close(RoomCloseCode.NotFound, "CHAT_NOT_FOUND");
    } else if (!this.isOpen(chat)) {
      this.sendEvent(server, ChatEvents.Error, { code: "CHAT_ENDED", ...this.endInfo(chat) });
      server.close(RoomCloseCode.Ended, "CHAT_ENDED");
    } else {
      this.store.charge(1);
      server.serializeAttachment({ f: 0 } satisfies Attachment);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  // ── Socket frames ─────────────────────────────────────────────────────────

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Charged before the frame is looked at, so every frame Cloudflare bills is counted, even one
    // that is refused, and an eviction can only overcount (Costs decision).
    const att = this.attachment(ws);
    att.f += 1;
    if ((att.f - 1) % FRAMES_PER_UNIT === 0 && this.store.hasSchema()) this.store.charge(1);
    ws.serializeAttachment(att);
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
    if (!att.seat || !att.pid) return this.refuse(ws, frame, "NOT_READY");
    switch (frame.ev) {
      case ChatEvents.SendMessage:
        return this.send(ws, att as Required<Attachment>, frame);
      case ChatEvents.PrekeyBundlePublish:
        return this.publishBundle(ws, att as Required<Attachment>, frame);
      default:
        return this.refuse(ws, frame, "BAD_PAYLOAD");
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = this.attachment(ws);
    if (!att.seat || !att.pid) return;
    if (this.socketsOf(att.seat, ws).length === 0)
      this.broadcast(ws, ChatEvents.Presence, { participantId: att.pid, online: false });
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
    const chat = this.store.chat();
    if (!chat) return reply({ ok: false, code: "CHAT_NOT_FOUND" });
    if (!this.isOpen(chat)) return reply({ ok: false, code: "CHAT_ENDED", ...this.endInfo(chat) });

    const pid = dev.deviceId;
    const secretHash = await sha256Hex(d.seatSecret);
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
      this.store.claimSeat(letter, pid, dev.boxPk, secretHash, Date.now());
      claimed = true;
    }

    const wasOnline = this.socketsOf(letter, ws).length > 0;
    // Read again: frames that arrived during the awaits above have counted themselves since.
    const att = this.attachment(ws);
    att.seat = letter;
    att.pid = pid;
    ws.serializeAttachment(att);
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
      sync: this.sync(code, Date.now()),
      chatTtl: chat.ttl_option as ChatTtlOption,
      chatEndsAt: chat.ends_at,
    });
    if (claimed) this.broadcast(ws, ChatEvents.ParticipantJoined, { chatId: code, participant: self });
    else if (!wasOnline) this.broadcast(ws, ChatEvents.Presence, { participantId: pid, online: true });
  }

  // ── Messages ──────────────────────────────────────────────────────────────

  private async send(ws: WebSocket, att: Required<Attachment>, frame: Frame): Promise<void> {
    const reply = (r: SendMessageAck) => this.ack(ws, frame, r);
    const d = frame.data;
    if (
      !isObject(d) ||
      d.bodyType !== "e2ee" ||
      typeof d.body !== "string" ||
      d.body.length === 0 ||
      (d.clientMessageId !== undefined && (typeof d.clientMessageId !== "string" || !UUID_REGEX.test(d.clientMessageId))) ||
      (d.burnAfterReading !== undefined && typeof d.burnAfterReading !== "boolean")
    )
      return reply({ ok: false, code: "BAD_PAYLOAD" });
    const code = await this.codeOf(d.chatId);
    if (!code) return reply({ ok: false, code: "BAD_CHAT_CONTEXT" });
    const chat = this.store.chat();
    const now = Date.now();
    if (!chat || !this.isOpen(chat, now)) return reply({ ok: false, code: "CHAT_ENDED" });

    // A lone seat has no one to write to: nothing is stored (ZSEC-1).
    const recipient = this.store.seats().find((s) => s.letter !== att.seat);
    if (!recipient) return reply({ ok: false, code: "NOT_READY" });
    const message = acceptableBody(d.body, code, att.pid, recipient.participant_id);
    if (!message) return reply({ ok: false, code: "BAD_PAYLOAD" });

    const clientId = (d.clientMessageId as string | undefined) ?? null;
    // A resend stores nothing and gets the first copy's ids (COR-7).
    const dup = clientId ? this.store.sent(att.seat, clientId) : null;
    if (dup) return reply(this.sentAck(dup, now));

    const expiresAt = chat.ttl_sec > 0 ? Math.min(now + chat.ttl_sec * 1000, chat.ends_at) : chat.ends_at;
    const row: MessageRow = {
      id: crypto.randomUUID(),
      client_id: clientId,
      sender: att.seat,
      body: strippedBody(message),
      created_at: now,
      expires_at: expiresAt,
      burn: d.burnAfterReading === true ? 1 : 0,
    };
    this.store.putMessage(row);
    // The other seat gets the exact bytes that were sent.
    this.broadcast(ws, ChatEvents.MessageCreated, this.envelope(row, code, att.pid, d.body));
    reply(this.sentAck(row, now));
  }

  private sentAck(row: MessageRow, now: number): SendMessageAck {
    return { ok: true, messageId: row.id, createdAt: iso(row.created_at), expiresAt: iso(row.expires_at), serverNow: now };
  }

  /**
   * The creator's bundle (SPEC §5.2): only the creator's seat publishes, the bundle must carry the
   * seat's device and box key, and the first publish wins; an identical republish is acked ok.
   */
  private async publishBundle(ws: WebSocket, att: Required<Attachment>, frame: Frame): Promise<void> {
    const d = frame.data;
    if (!isObject(d) || d.v !== 3 || d.participantId !== att.pid) return this.refuse(ws, frame, "BAD_PAYLOAD");
    if (!(await this.codeOf(d.chatId))) return this.refuse(ws, frame, "BAD_PAYLOAD");
    const chat = this.store.chat();
    if (!chat || !this.isOpen(chat)) return this.refuse(ws, frame, "CHAT_ENDED");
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

  private isOpen(chat: ChatRow, now = Date.now()): boolean {
    return chat.state === "open" && chat.ends_at > now;
  }

  private endInfo(chat: ChatRow): { reason: ChatEndReason; by?: string } {
    const reason = (chat.state === "ended" ? chat.end_reason : "expired") as ChatEndReason;
    const by = chat.ended_by ? this.participantIds()[chat.ended_by] : undefined;
    return { reason, ...(by ? { by } : {}) };
  }

  // ── Socket helpers ────────────────────────────────────────────────────────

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
    return this.ctx
      .getWebSockets()
      .filter((s) => s !== except && s.readyState === WebSocket.OPEN && this.attachment(s).seat === letter);
  }

  /** To every seated socket but `except`. */
  private broadcast(except: WebSocket, ev: string, data: unknown): void {
    for (const s of this.ctx.getWebSockets()) {
      if (s === except || s.readyState !== WebSocket.OPEN || !this.attachment(s).seat) continue;
      this.sendEvent(s, ev, data);
    }
  }

  private sendEvent(ws: WebSocket, ev: string, data: unknown): void {
    ws.send(JSON.stringify({ ev, data }));
  }

  private sendError(ws: WebSocket, code: ChatErrorCode): void {
    this.sendEvent(ws, ChatEvents.Error, { code });
  }

  private ack(ws: WebSocket, frame: Frame, data: unknown): void {
    if (frame.id === undefined) return;
    ws.send(JSON.stringify({ id: frame.id, ev: ACK_EVENT, data }));
  }

  /** Through the frame's ack when it wants one, else as a chat:error. */
  private refuse(ws: WebSocket, frame: Frame, code: ChatErrorCode): void {
    if (frame.id !== undefined) return this.ack(ws, frame, { ok: false, code } satisfies AckError);
    this.sendError(ws, code);
  }
}
