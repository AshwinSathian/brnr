import type {
  AckError,
  ChatEndedPayload,
  ChatEndReason,
  ChatErrorCode,
  ChatId,
  ChatParticipantPayload,
  ClientHelloAck,
  ErrorPayload,
  MessageSeenPayloadV1,
  NicknameUpdatedPayload,
  ParticipantId,
  ParticipantJoinedPayload,
  ParticipantLeftPayload,
  PresencePayload,
  SendMessageAck,
  TypingPayload,
} from '@brnr/contracts';
import {
  ChatEvents,
  DeleteCapabilityErrorCode,
  E2EE_PROTOCOL,
  type OneTimePrekeyPublic,
  OTP_WATERMARK,
  type PrekeyBundleRequestPayload,
  type PrekeyBundleResponsePayloadV2,
  MessageBodyType,
} from '@brnr/contracts';
import {
  ArgumentMetadata,
  BadRequestException,
  OnModuleDestroy,
  OnModuleInit,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  Ack,
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { randomUUID } from 'node:crypto';
import type { DefaultEventsMap, Namespace, Socket } from 'socket.io';
import { AppLogger } from '../common/logger/logger.service';
import { clientIp, storageBucket } from '../common/net/client-ip';
import { localRateHit, wsRateHit, wsRateRefund } from '../common/ws-rate';
import type { Env } from '../config/env.schema';
import { DeviceRepo } from '../devices/repos/device.repo';
import {
  ChatClosedError,
  DeleteCapabilityInvalidError,
  DeleteCapabilityMissingError,
  DeleteForbiddenError,
  MessageStoreService,
} from '../messages/message-store.service';
import { MetricsService } from '../metrics/metrics.service';
import { PresenceRegistry } from '../presence/presence.registry';
import { MEMORY_FULL, RedisService } from '../redis/redis.service';
import {
  isAcceptableE2eeBody,
  isValidOtpPublic,
  verifiedPublishedBundle,
} from './e2ee';
import { OneTimePrekeyRepo } from './one-time-prekey.repo';
import { PrekeyBundleRepo } from './prekey-bundle.repo';
import { chatRoom } from './room';
import { SeatsRepo } from './seats.repo';
import {
  ClientHelloDto,
  DeleteMessageDto,
  MessageBurnDto,
  MessageSeenDto,
  OneTimePrekeysPublishDto,
  PrekeyBundlePublishDto,
  PrekeyBundleRequestDto,
  SendMessageDto,
  SetNicknameDto,
  TypingDto,
} from './dto';

/** Set only once a hello was acked ok: every handler but the hello needs `chatId`. */
type SocketData = {
  userId?: string;
  participantId?: string;
  chatId?: string;
  chatEndsAt?: number;
  ttlSec?: number;
  /** The seat's bound signing key (D1): every bundle this socket publishes must carry it. */
  signPk?: string;
  helloInFlight?: boolean;
  /** Its disconnect is not a presence change: the seat moved to another tab, left, or the chat ended. */
  quiet?: boolean;
  disconnectReason?: string;
};

type ChatSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  SocketData
>;

type AckFn = (x: unknown) => void;

/** Rate-limit buckets that are not Socket.IO events. */
const WS_CONNECT = 'ws:connect';
const HELLO_PER_IP = 'ws:hello_ip';
const SEND_PER_IP = 'ws:send_ip';
const NOT_FOUND_PER_IP = 'ws:not_found_ip';
const STORE_BUDGET = 'store_budget';

/**
 * Bytes one IPv4 address or IPv6 /48 may store a day (ZSEC-1): the body plus about what Redis
 * spends on each message's record, index and resend entries. Messages live at most a day, so
 * one bucket holds at most twice this at once (a full window, then the next one).
 * ponytail: 4 MiB is ~2,700 typical messages a day (a short text pads to a ~400-700 B body,
 * ~1.5 KB charged) or ~300 of the largest (12 KB); a very chatty pair behind one IP or a
 * shared CGNAT/carrier bucket can run out. Raise it, or count per seat too, if that happens.
 */
export const STORE_BUDGET_BYTES_PER_DAY = 4 * 1024 * 1024;
/** MEMORY USAGE puts a message's record, index and resend entries at ~850 B beyond its body. */
const MESSAGE_OVERHEAD_BYTES = 1024;
const HELLO_TIMEOUT_MS = 10_000;
const GRACE_SWEEP_MS = 60_000;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

@WebSocketGateway({
  namespace: '/chat',
  cors: {
    origin: (
      process.env['ALLOWED_WS_ORIGIN'] ?? 'https://brnr.ashwinsathian.com'
    )
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    credentials: true,
  },
})
export class ChatGateway implements OnModuleInit, OnModuleDestroy {
  /** The /chat namespace (a namespaced gateway is handed its Namespace, not the Server). */
  @WebSocketServer()
  server!: Namespace;

  private readonly wsValidation = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });

  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly devices: DeviceRepo,
    private readonly store: MessageStoreService,
    private readonly seats: SeatsRepo,
    private readonly logger: AppLogger,
    private readonly presence: PresenceRegistry,
    private readonly prekeyRepo: PrekeyBundleRepo,
    private readonly otpRepo: OneTimePrekeyRepo,
    private readonly metrics: MetricsService,
    private readonly redis: RedisService,
  ) {}

  onModuleInit(): void {
    // Grace timers live in this process; the sweep catches what a restart dropped.
    this.sweepTimer = setInterval(() => void this.sweepGrace(), GRACE_SWEEP_MS);
    this.sweepTimer.unref?.();
    void this.markOrphanedChatsAbsent();
    // A Redis restart lost every chat (no persistence): make each client hello again. Closing the
    // transport reads as a dropped connection, so clients reconnect by themselves; a server
    // disconnect() would tell them not to.
    this.redis.onReconnect(() => this.dropConnections());
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  dropConnections(): void {
    for (const s of this.server?.sockets.values() ?? []) s.conn.close();
  }

  private graceMs(): number {
    return this.config.get('SESSION_GRACE_SEC', { infer: true }) * 1000;
  }

  /**
   * WebSocket abuse protection, in Redis so limits survive reconnects and restarts.
   * Connects count per real client IP; hellos per IP (loosely) and per IP + verified burner;
   * every other event per participant + IP.
   */
  private async wsAllow(
    client: ChatSocket,
    event: string,
    opts: { limit: number; windowMs: number; who?: string; cost?: number },
  ): Promise<boolean> {
    const key = this.rateKey(client, event, opts.who);
    try {
      return await wsRateHit(
        this.redis,
        key,
        opts.limit,
        opts.windowMs,
        opts.cost,
      );
    } catch (err) {
      // Redis slow or down: keep limiting in-process rather than failing open.
      this.logger.warn('ws_rate_check_failed', {
        event,
        error: err instanceof Error ? err.message : 'unknown',
      });
      return localRateHit(
        key,
        opts.limit,
        opts.windowMs,
        Date.now(),
        undefined,
        opts.cost,
      );
    }
  }

  private rateKey(client: ChatSocket, event: string, whoOpt?: string): string {
    let ip = clientIp(
      client.handshake.address,
      client.handshake.headers?.['cf-connecting-ip'],
    );
    if (event === STORE_BUDGET) ip = storageBucket(ip);
    const who =
      whoOpt ??
      (event === WS_CONNECT || event === HELLO_PER_IP
        ? ''
        : `${client.data.participantId ?? client.data.userId ?? client.id}:`);
    const prefix = this.config.get('REDIS_KEY_PREFIX', { infer: true });
    return `${prefix}ws_rate:${event}:${who}${ip}`;
  }

  handleConnection(client: ChatSocket): Promise<void> {
    this.metrics.wsConnectionsActive.inc();
    this.logger.log('ws_connected', { sid: client.id, nsp: client.nsp.name });

    // Armed before any await: a socket that never completes a hello is dropped.
    const helloTimeout = setTimeout(() => {
      if (!client.data.chatId)
        this.disconnectWithReason(client, 'hello_timeout');
    }, HELLO_TIMEOUT_MS);
    helloTimeout.unref?.();
    client.once('disconnect', () => clearTimeout(helloTimeout));

    return this.wsAllow(client, WS_CONNECT, {
      limit: 30,
      windowMs: 60_000,
    }).then((ok) => {
      if (!ok) this.disconnectWithReason(client, 'connect_rate_limited');
    });
  }

  handleDisconnect(client: ChatSocket): void {
    this.metrics.wsConnectionsActive.dec();
    const b = this.presence.unregister(client.id);
    this.logger.log('ws_disconnected', {
      sid: client.id,
      nsp: client.nsp.name,
      chatId: client.data.chatId ?? null,
      reason: client.data.disconnectReason ?? null,
    });
    if (!b) return;
    if (b.participantOffline && !client.data.quiet) {
      const payload: PresencePayload = {
        participantId: b.participantId,
        online: false,
      };
      this.server.to(chatRoom(b.chatId)).emit(ChatEvents.Presence, payload);
    }
    if (b.chatEmpty) void this.startGrace(b.chatId);
  }

  // ── Chat end and grace ─────────────────────────────────────────────────────

  /**
   * Ends a chat (Data flow "End"): record flipped, every chat key deleted, prekeys of
   * everyone who held a seat deleted. Returns false if the chat was not open. The caller
   * acks first, then calls notifyEnded.
   */
  async endChat(
    chatId: string,
    reason: ChatEndReason,
    by = '',
    expectedAbsentSince = '',
  ): Promise<boolean> {
    const participants = await this.seats.end(
      chatId,
      reason,
      by,
      expectedAbsentSince,
    );
    if (participants === null) return false;
    await Promise.all(participants.map((p) => this.dropPrekeys(chatId, p)));
    this.metrics.chatEndTotal.inc({ reason });
    this.logger.log('chat_ended', { chatId, reason });
    return true;
  }

  /** Tells the room why the chat ended, then disconnects every socket in it. */
  async notifyEnded(chatId: string, payload: ChatEndedPayload): Promise<void> {
    const room = chatRoom(chatId);
    this.server.to(room).emit(ChatEvents.Ended, payload);
    for (const sock of await this.server.in(room).fetchSockets()) {
      try {
        (sock.data as SocketData).quiet = true;
        sock.disconnect(true);
      } catch {
        // already gone
      }
    }
  }

  private async dropPrekeys(chatId: string, participantId: string) {
    await this.prekeyRepo.delete(chatId, participantId);
    await this.prekeyRepo.takeWaiting(chatId, participantId);
    await this.otpRepo.deleteAll(chatId, participantId);
  }

  /** The chat's last socket went away: a session chat starts its grace period (D7). */
  private async startGrace(chatId: string): Promise<void> {
    try {
      const since = await this.seats.markAbsent(chatId, this.graceMs());
      if (since === null) return;
      setTimeout(
        () => void this.endIfAbsent(chatId, String(since)),
        this.graceMs(),
      ).unref?.();
    } catch (err) {
      this.logger.warn('grace_start_failed', {
        chatId,
        error: err instanceof Error ? err.message : 'unknown',
      });
    }
  }

  async endIfAbsent(chatId: string, absentSince: string): Promise<void> {
    // Someone came back between the stamp and now (single process, see PresenceRegistry).
    if (this.presence.chatSocketCount(chatId) > 0) {
      await this.seats.touch(chatId);
      return;
    }
    if (await this.endChat(chatId, 'absent', '', absentSince))
      await this.notifyEnded(chatId, { reason: 'absent' });
  }

  /**
   * Boot: a restart drops every socket without a disconnect, so no session chat would start
   * its grace. Mark each one nobody is connected to as absent now; a returning hello clears
   * it, and the sweep ends the rest (COR-13).
   * ponytail: presence is in-process, so this is only right with one API process (PM2 runs
   * one); a shared presence store if the API ever scales out.
   */
  async markOrphanedChatsAbsent(): Promise<void> {
    try {
      for (const chatId of await this.seats.openSessionChats()) {
        if (this.presence.chatSocketCount(chatId) > 0) continue;
        await this.startGrace(chatId);
        // A hello that landed meanwhile already touched the record: undo the stamp.
        if (this.presence.chatSocketCount(chatId) > 0)
          await this.seats.touch(chatId);
      }
    } catch (err) {
      this.logger.warn('grace_boot_failed', {
        error: err instanceof Error ? err.message : 'unknown',
      });
    }
  }

  /** Ends session chats whose grace ran out while no timer was armed (restart). */
  async sweepGrace(now = Date.now()): Promise<void> {
    try {
      for (const chatId of await this.seats.overdue(now)) {
        const rec = await this.seats.getRecord(chatId);
        // Back and absent again since overdue() read it: its new grace hasn't run out.
        if (!rec?.absentSince || rec.absentSince + this.graceMs() > now)
          continue;
        await this.endIfAbsent(chatId, String(rec.absentSince));
      }
    } catch (err) {
      this.logger.warn('grace_sweep_failed', {
        error: err instanceof Error ? err.message : 'unknown',
      });
    }
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private disconnectWithReason(client: ChatSocket, reason: string): void {
    client.data.disconnectReason = reason;
    this.logger.warn('ws_disconnect_initiated', {
      sid: client.id,
      nsp: client.nsp.name,
      reason,
    });
    client.disconnect(true);
  }

  /** Refuses an event: through its ack when it has one, else as a chat:error. */
  private refuse(client: ChatSocket, code: ChatErrorCode, ack?: AckFn): void {
    if (ack) {
      const r: AckError = { ok: false, code };
      ack(r);
      return;
    }
    const payload: ErrorPayload = { code };
    client.emit(ChatEvents.Error, payload);
  }

  /** The socket's seat, or null after refusing with NOT_READY (P-A8: no disconnect). */
  private seated(
    client: ChatSocket,
    ack?: AckFn,
  ): { chatId: string; participantId: string } | null {
    const { chatId, participantId } = client.data;
    if (chatId && participantId) return { chatId, participantId };
    this.refuse(client, 'NOT_READY', ack);
    return null;
  }

  private async validateDto<T>(raw: unknown, cls: new () => T): Promise<T> {
    const meta: ArgumentMetadata = { type: 'body', metatype: cls, data: '' };
    return (await this.wsValidation.transform(raw, meta)) as T;
  }

  private validationDetails(err: unknown): string[] {
    if (!(err instanceof BadRequestException)) return [];
    const r = err.getResponse();
    return isObject(r) && Array.isArray(r.message)
      ? r.message.filter((m): m is string => typeof m === 'string').slice(0, 10)
      : [];
  }

  private async roster(chatId: string): Promise<ChatParticipantPayload[]> {
    const [list, nicks] = await Promise.all([
      this.seats.list(chatId),
      this.seats.nicknames(chatId),
    ]);
    return list.map((s) => ({
      participantId: s.participantId,
      state: s.state,
      online: this.presence.isOnline(chatId, s.participantId),
      ...(nicks[s.participantId] ? { nickname: nicks[s.participantId] } : {}),
    }));
  }

  private missKey(client: ChatSocket): string {
    const ip = clientIp(
      client.handshake.address,
      client.handshake.headers?.['cf-connecting-ip'],
    );
    return `${this.config.get('REDIS_KEY_PREFIX', { infer: true })}ws_rate:${NOT_FOUND_PER_IP}:${ip}`;
  }

  private async missBudgetSpent(client: ChatSocket): Promise<boolean> {
    try {
      return Number(await this.redis.get(this.missKey(client))) >= 20;
    } catch {
      return false;
    }
  }

  // ── Hello ──────────────────────────────────────────────────────────────────

  /**
   * Acked. Order (plan Data flow): limits → protocol → payload → JWT → device → record and
   * seat (one Lua call) → join → presence → touch → sync → ack. Nothing is written before
   * the seat check. Refusals keep the socket; the hello timeout drops one that never succeeds.
   */
  @SubscribeMessage(ChatEvents.ClientHello)
  async onClientHello(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    @Ack() ack?: AckFn,
  ): Promise<void> {
    const reply = (r: ClientHelloAck) => ack?.(r);
    if (client.data.chatId || client.data.helloInFlight) {
      reply({ ok: false, code: 'BAD_PAYLOAD' });
      return;
    }
    client.data.helloInFlight = true;
    try {
      await this.hello(client, raw, reply);
    } catch (err) {
      this.logger.error(
        'ws_hello_failed',
        err instanceof Error ? err.stack : undefined,
        { sid: client.id },
      );
      reply({ ok: false, code: 'INTERNAL' });
    } finally {
      client.data.helloInFlight = false;
    }
  }

  private async hello(
    client: ChatSocket,
    raw: unknown,
    reply: (r: ClientHelloAck) => void,
  ): Promise<void> {
    if (
      !(await this.wsAllow(client, HELLO_PER_IP, {
        limit: 120,
        windowMs: 60_000,
      }))
    ) {
      reply({ ok: false, code: 'RATE_LIMITED' });
      this.disconnectWithReason(client, 'hello_rate_limited');
      return;
    }

    if (!isObject(raw) || raw.e2eeProtocol !== E2EE_PROTOCOL) {
      reply({ ok: false, code: 'CLIENT_OUTDATED' });
      return;
    }

    let dto: ClientHelloDto;
    try {
      dto = await this.validateDto(raw, ClientHelloDto);
    } catch (err) {
      this.logger.warn('ws_hello_bad_payload', {
        sid: client.id,
        details: this.validationDetails(err),
      });
      reply({ ok: false, code: 'BAD_PAYLOAD' });
      return;
    }

    // The participant is the chat-scoped device in the bundle (D3): strict parse, both
    // signatures, no OTP.
    const deviceId = isObject(dto.e2eeDeviceBundle)
      ? dto.e2eeDeviceBundle.deviceId
      : undefined;
    const bundle =
      typeof deviceId === 'string'
        ? verifiedPublishedBundle(dto.e2eeDeviceBundle, deviceId)
        : null;
    if (bundle === null) {
      reply({ ok: false, code: 'BAD_PAYLOAD' });
      return;
    }
    const participantId = bundle.deviceId;

    let userId: string;
    try {
      const decoded: unknown = this.jwt.verify(dto.accessToken, {
        secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
      });
      if (!isObject(decoded) || typeof decoded.sub !== 'string')
        throw new Error('no sub');
      userId = decoded.sub;
    } catch {
      reply({ ok: false, code: 'UNAUTHENTICATED' });
      return;
    }

    // Per burner and IP, so people behind one carrier NAT don't share one budget.
    if (
      !(await this.wsAllow(client, ChatEvents.ClientHello, {
        limit: 20,
        windowMs: 60_000,
        who: `${userId}:`,
      }))
    ) {
      reply({ ok: false, code: 'RATE_LIMITED' });
      this.disconnectWithReason(client, 'hello_rate_limited');
      return;
    }

    const device = await this.devices.getByUserDevice(userId, participantId);
    if (!device || device.revoked) {
      reply({ ok: false, code: 'DEVICE_NOT_REGISTERED' });
      return;
    }

    // An IP out of misses can't keep guessing: refuse before the lookup, not just after.
    if (await this.missBudgetSpent(client)) {
      reply({ ok: false, code: 'RATE_LIMITED' });
      return;
    }

    const claim = await this.seats.claim(dto.chatId, {
      participantId,
      signPk: bundle.deviceSignPk,
      seatSecret: dto.seatSecret,
      intent: dto.intent,
    });
    this.metrics.seatClaimTotal.inc({ result: claim.result });
    switch (claim.result) {
      case 'NOT_FOUND':
        // Guessing codes by hello has its own budget, like availability: 20 misses an hour per IP.
        return reply({
          ok: false,
          code: (await this.wsAllow(client, NOT_FOUND_PER_IP, {
            limit: 20,
            windowMs: 3_600_000,
            who: '',
          }))
            ? 'CHAT_NOT_FOUND'
            : 'RATE_LIMITED',
        });
      case 'ENDED':
        return reply({
          ok: false,
          code: 'CHAT_ENDED',
          reason: claim.reason,
          ...(claim.by ? { by: claim.by } : {}),
        });
      case 'FULL':
        return reply({ ok: false, code: 'CHAT_FULL' });
      case 'NOT_SEATED':
      case 'SEAT_MISMATCH':
        return reply({ ok: false, code: claim.result });
    }

    const record = await this.seats.getRecord(dto.chatId);
    if (!record) return reply({ ok: false, code: 'CHAT_NOT_FOUND' });

    const room = chatRoom(dto.chatId);
    await client.join(room);
    // The socket may have gone during the awaits above: never register a dead one.
    if (!client.connected) return;
    const cameOnline = this.presence.register({
      socketId: client.id,
      chatId: dto.chatId,
      participantId,
    });

    // The chat may have ended between the seat check and now (grace, wipe).
    if (!(await this.seats.touch(dto.chatId))) {
      this.presence.unregister(client.id);
      await client.leave(room);
      const ended = await this.seats.getRecord(dto.chatId);
      return reply({
        ok: false,
        code: 'CHAT_ENDED',
        reason: ended?.endReason ?? 'expired',
        ...(ended?.endedBy ? { by: ended.endedBy } : {}),
      });
    }

    client.data.userId = userId;
    client.data.participantId = participantId;
    client.data.chatId = dto.chatId;
    client.data.chatEndsAt = record.chatEndsAt;
    client.data.ttlSec = record.ttlSec;
    client.data.signPk = bundle.deviceSignPk;

    // Gone while touch ran (a concurrent hello may have moved the seat): don't kick the winner.
    if (!client.connected) {
      this.presence.unregister(client.id);
      return;
    }

    // One live socket per seat (B1): an older one, e.g. another tab, is told and dropped.
    for (const sid of this.presence.socketIds(dto.chatId, participantId)) {
      if (sid === client.id) continue;
      const old = this.server.sockets.get(sid) as ChatSocket | undefined;
      if (!old) continue;
      old.data.quiet = true;
      old.emit(ChatEvents.SeatMoved, {});
      old.disconnect(true);
    }

    const [roster, sync, otpCount] = await Promise.all([
      this.roster(dto.chatId),
      this.store.sync(dto.chatId),
      this.otpRepo.count(dto.chatId, participantId),
    ]);
    const self = roster.find((p) => p.participantId === participantId)!;
    reply({
      ok: true,
      self,
      roster,
      sync,
      chatTtl: record.ttlOption,
      chatEndsAt: record.chatEndsAt,
      otpCount,
    });
    this.logger.log('ws_hello_ok', {
      chatId: dto.chatId,
      claim: claim.result,
      syncCount: sync.messages.length,
    });

    if (claim.result === 'CLAIMED') {
      const joined: ParticipantJoinedPayload = {
        chatId: dto.chatId,
        participant: self,
      };
      client.to(room).emit(ChatEvents.ParticipantJoined, joined);
    } else if (cameOnline) {
      const payload: PresencePayload = { participantId, online: true };
      client.to(room).emit(ChatEvents.Presence, payload);
    }
  }

  // ── Messages ───────────────────────────────────────────────────────────────

  @SubscribeMessage(ChatEvents.SendMessage)
  async onSendMessage(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    @Ack() ack?: AckFn,
  ): Promise<void> {
    const seat = this.seated(client, ack);
    if (!seat) return;
    const reply = (r: SendMessageAck) => ack?.(r);

    let dto: SendMessageDto;
    try {
      dto = await this.validateDto(raw, SendMessageDto);
    } catch (err) {
      this.logger.warn('ws_send_bad_payload', {
        sid: client.id,
        details: this.validationDetails(err),
      });
      return reply({ ok: false, code: 'BAD_PAYLOAD' });
    }
    if (dto.chatId !== seat.chatId)
      return reply({ ok: false, code: 'BAD_CHAT_CONTEXT' });

    // Roughly one message every 2 s per seat, and 60 a minute per IP across all its chats
    // (one IP could otherwise open 200 chats a day and fill Redis).
    if (
      !(await this.wsAllow(client, ChatEvents.SendMessage, {
        limit: 30,
        windowMs: 60_000,
      })) ||
      !(await this.wsAllow(client, SEND_PER_IP, {
        limit: 60,
        windowMs: 60_000,
        who: '',
      }))
    )
      return reply({ ok: false, code: 'RATE_LIMITED' });

    // E2EE v2 only: a plaintext body can't be authenticated, and accepting one would let
    // a server or client downgrade a chat (plan §8.7).
    if (
      dto.bodyType !== MessageBodyType.E2EE ||
      !isAcceptableE2eeBody(dto.body, dto.chatId, seat.participantId)
    )
      return reply({ ok: false, code: 'BAD_PAYLOAD' });

    // Headroom for chats already running, then each IP's daily share of storage (ZSEC-1).
    if ((await this.redis.memoryUse()) >= MEMORY_FULL)
      return reply({ ok: false, code: 'BUSY' });
    const cost = dto.body.length + MESSAGE_OVERHEAD_BYTES;
    if (
      !(await this.wsAllow(client, STORE_BUDGET, {
        limit: STORE_BUDGET_BYTES_PER_DAY,
        windowMs: 86_400_000,
        who: '',
        cost,
      }))
    )
      return reply({ ok: false, code: 'RATE_LIMITED' });
    // Charged up front so concurrent sends can't overshoot; given back unless a new message
    // was stored (refused, duplicate resend, error).
    let stored = false;
    const refund = () =>
      stored
        ? undefined
        : wsRateRefund(
            this.redis,
            this.rateKey(client, STORE_BUDGET, ''),
            cost,
          ).catch(() => undefined);

    try {
      const env = await this.store.putMessage(
        {
          messageId: randomUUID(),
          chatId: dto.chatId,
          senderDeviceId: seat.participantId,
          bodyType: MessageBodyType.E2EE,
          body: dto.body,
          ...(dto.clientMessageId
            ? { clientMessageId: dto.clientMessageId }
            : {}),
          ...(dto.burnAfterReading === true ? { burnAfterReading: true } : {}),
        },
        {
          ttlSec: client.data.ttlSec ?? 0,
          chatEndsAt: client.data.chatEndsAt ?? 0,
        },
        { deleteTokenHash: dto.deleteTokenHash },
      );
      stored = !env.duplicate;
      // A resend of a stored message: the room already has it (COR-7).
      if (!env.duplicate)
        client.to(chatRoom(dto.chatId)).emit(ChatEvents.MessageCreated, env);
      reply({
        ok: true,
        messageId: env.messageId,
        createdAt: env.createdAt,
        expiresAt: env.expiresAt,
        serverNow: Date.now(),
      });
      this.metrics.messagesSentTotal.inc();
    } catch (err) {
      if (err instanceof ChatClosedError)
        return reply({ ok: false, code: err.code });
      this.logger.error(
        'ws_send_store_failed',
        err instanceof Error ? err.stack : undefined,
        { chatId: dto.chatId },
      );
      reply({ ok: false, code: 'INTERNAL' });
    } finally {
      await refund();
    }
  }

  @SubscribeMessage(ChatEvents.DeleteMessage)
  async onDeleteMessage(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    @Ack() ack?: AckFn,
  ): Promise<void> {
    const seat = this.seated(client, ack);
    if (!seat) return;
    if (
      !(await this.wsAllow(client, ChatEvents.DeleteMessage, {
        limit: 60,
        windowMs: 60_000,
      }))
    )
      return this.refuse(client, 'RATE_LIMITED', ack);

    let dto: DeleteMessageDto;
    try {
      dto = await this.validateDto(raw, DeleteMessageDto);
    } catch {
      return this.refuse(client, 'BAD_PAYLOAD', ack);
    }
    if (dto.chatId !== seat.chatId)
      return this.refuse(client, 'BAD_CHAT_CONTEXT', ack);

    try {
      const tomb = await this.store.deleteMessage(dto.chatId, dto.messageId, {
        deleteToken: dto.deleteToken,
        requesterDeviceId: seat.participantId,
      });
      this.server
        .to(chatRoom(dto.chatId))
        .emit(ChatEvents.MessageDeleted, tomb);
      ack?.({ ok: true });
    } catch (err) {
      if (err instanceof DeleteCapabilityMissingError)
        return this.refuse(client, DeleteCapabilityErrorCode.Missing, ack);
      if (err instanceof DeleteCapabilityInvalidError)
        return this.refuse(client, DeleteCapabilityErrorCode.Invalid, ack);
      if (err instanceof DeleteForbiddenError)
        return this.refuse(client, 'FORBIDDEN', ack);
      this.logger.error(
        'ws_delete_failed',
        err instanceof Error ? err.stack : undefined,
        { chatId: dto.chatId },
      );
      this.refuse(client, 'INTERNAL', ack);
    }
  }

  @SubscribeMessage(ChatEvents.MessageBurn)
  async onMessageBurn(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    @Ack() ack?: AckFn,
  ): Promise<void> {
    const seat = this.seated(client, ack);
    if (!seat) return;
    if (
      !(await this.wsAllow(client, ChatEvents.MessageBurn, {
        limit: 60,
        windowMs: 60_000,
      }))
    )
      return this.refuse(client, 'RATE_LIMITED', ack);
    let dto: MessageBurnDto;
    try {
      dto = await this.validateDto(raw, MessageBurnDto);
    } catch {
      return this.refuse(client, 'BAD_PAYLOAD', ack);
    }
    if (dto.chatId !== seat.chatId)
      return this.refuse(client, 'BAD_CHAT_CONTEXT', ack);
    try {
      const tomb = await this.store.burnMessage(
        dto.chatId,
        dto.messageId,
        seat.participantId,
      );
      if (tomb)
        this.server
          .to(chatRoom(dto.chatId))
          .emit(ChatEvents.MessageDeleted, tomb);
      ack?.({ ok: true });
    } catch (err) {
      this.logger.error(
        'ws_burn_failed',
        err instanceof Error ? err.stack : undefined,
        { chatId: dto.chatId },
      );
      this.refuse(client, 'INTERNAL', ack);
    }
  }

  // ── Wipe and Leave ─────────────────────────────────────────────────────────

  /**
   * Ends the chat for both seats (D11). Idempotent: a chat that already ended acks ok and the
   * room is told again, in case the first attempt died before it was. The ack goes first:
   * the requester is in the room, and a disconnected socket never gets its ack (P-A2).
   */
  @SubscribeMessage(ChatEvents.PanicWipe)
  async onPanicWipe(
    @ConnectedSocket() client: ChatSocket,
    @Ack() ack?: AckFn,
  ): Promise<void> {
    const seat = this.seated(client, ack);
    if (!seat) return;
    try {
      const now = await this.endChat(seat.chatId, 'wiped', seat.participantId);
      const rec = now ? null : await this.seats.getRecord(seat.chatId);
      if (rec?.state === 'open') throw new Error('wipe did not end the chat');
      ack?.({ ok: true });
      await this.notifyEnded(seat.chatId, {
        reason: rec?.endReason ?? 'wiped',
        by: rec ? rec.endedBy : seat.participantId,
      });
      if (now) this.metrics.wipesTotal.inc();
    } catch (err) {
      this.logger.error(
        'ws_panic_wipe_failed',
        err instanceof Error ? err.stack : undefined,
        { chatId: seat.chatId },
      );
      this.refuse(client, 'INTERNAL', ack);
    }
  }

  /**
   * Leaves for good (D2): the seat stays counted, its secret and prekeys are deleted, the
   * other seat is told. When no active seat remains the chat ends. Acked before the
   * disconnect.
   */
  @SubscribeMessage(ChatEvents.Leave)
  async onLeave(
    @ConnectedSocket() client: ChatSocket,
    @Ack() ack?: AckFn,
  ): Promise<void> {
    const seat = this.seated(client, ack);
    if (!seat) return;
    let remaining: number;
    try {
      remaining = await this.seats.leave(seat.chatId, seat.participantId);
      await this.dropPrekeys(seat.chatId, seat.participantId);
    } catch (err) {
      this.logger.error(
        'ws_leave_failed',
        err instanceof Error ? err.stack : undefined,
        { chatId: seat.chatId },
      );
      return this.refuse(client, 'INTERNAL', ack);
    }
    ack?.({ ok: true });
    if (remaining >= 0) {
      const left: ParticipantLeftPayload = {
        participantId: seat.participantId,
      };
      client.to(chatRoom(seat.chatId)).emit(ChatEvents.ParticipantLeft, left);
    }
    if (
      remaining === 0 &&
      (await this.endChat(seat.chatId, 'left', seat.participantId))
    ) {
      await this.notifyEnded(seat.chatId, {
        reason: 'left',
        by: seat.participantId,
      });
      return;
    }
    // Leaving is not going offline: no presence event for this socket.
    client.data.quiet = true;
    this.disconnectWithReason(client, 'left');
  }

  // ── Prekeys ────────────────────────────────────────────────────────────────

  @SubscribeMessage(ChatEvents.PrekeyBundlePublish)
  async onPrekeyBundlePublish(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    const seat = this.seated(client);
    if (!seat) return;
    if (
      !(await this.wsAllow(client, ChatEvents.PrekeyBundlePublish, {
        limit: 60,
        windowMs: 60_000,
      }))
    )
      return;
    let dto: PrekeyBundlePublishDto;
    try {
      dto = await this.validateDto(raw, PrekeyBundlePublishDto);
    } catch {
      return this.refuse(client, 'BAD_PAYLOAD');
    }
    if (dto.chatId !== seat.chatId || dto.participantId !== seat.participantId)
      return this.refuse(client, 'BAD_PAYLOAD');

    // M-1: refuse a bundle that fails the strict parse or a signature, carries an OTP, or
    // names another device, before it reaches Redis (SPEC §5.4).
    const bundle = verifiedPublishedBundle(dto.bundle, seat.participantId);
    // Same device id, other keys: a key swap on a seat bound to its signing key (D1, P-B3).
    if (bundle === null || bundle.deviceSignPk !== client.data.signPk)
      return this.refuse(client, 'BAD_PAYLOAD');

    // A write racing the chat's end would outlive it.
    if (!(await this.seats.isOpen(seat.chatId))) return;
    await this.prekeyRepo.upsert(dto.chatId, dto.participantId, bundle);
    // Clients publish OTPs first, so a waiter usually gets a 4-DH bundle; with an empty pool
    // it still gets one (3-DH), never nothing (COR-6).
    await this.deliverToWaiter(dto.chatId, dto.participantId);
  }

  @SubscribeMessage(ChatEvents.OneTimePrekeysPublish)
  async onOneTimePrekeysPublish(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    const seat = this.seated(client);
    if (!seat) return;
    if (
      !(await this.wsAllow(client, ChatEvents.OneTimePrekeysPublish, {
        limit: 10,
        windowMs: 60_000,
      }))
    )
      return;
    let dto: OneTimePrekeysPublishDto;
    try {
      dto = await this.validateDto(raw, OneTimePrekeysPublishDto);
    } catch {
      return this.refuse(client, 'BAD_PAYLOAD');
    }
    if (dto.chatId !== seat.chatId || dto.participantId !== seat.participantId)
      return this.refuse(client, 'BAD_PAYLOAD');
    const otps: OneTimePrekeyPublic[] = dto.otps.map((o) => ({
      otpId: o.otpId,
      pk: o.pk,
    }));
    if (
      !otps.every(isValidOtpPublic) ||
      new Set(otps.map((o) => o.otpId)).size !== otps.length
    )
      return this.refuse(client, 'BAD_PAYLOAD');
    // A write racing the chat's end would outlive it.
    if (!(await this.seats.isOpen(seat.chatId))) return;
    await this.otpRepo.publish(dto.chatId, dto.participantId, otps);
    await this.deliverToWaiter(dto.chatId, dto.participantId);
  }

  @SubscribeMessage(ChatEvents.PrekeyBundleRequest)
  async onPrekeyBundleRequest(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    const seat = this.seated(client);
    if (!seat) return;
    if (
      !(await this.wsAllow(client, ChatEvents.PrekeyBundleRequest, {
        limit: 10,
        windowMs: 30_000,
      }))
    )
      return;
    let dto: PrekeyBundleRequestDto;
    try {
      dto = await this.validateDto(raw, PrekeyBundleRequestDto);
    } catch {
      return this.refuse(client, 'BAD_PAYLOAD');
    }
    if (
      dto.chatId !== seat.chatId ||
      dto.requesterParticipantId !== seat.participantId
    )
      return this.refuse(client, 'BAD_PAYLOAD');

    const response = await this.bundleResponse(
      dto.chatId,
      dto.requesterParticipantId,
      dto.targetParticipantId,
    );
    if (
      !response.found &&
      (await this.seats.get(dto.chatId, dto.targetParticipantId))?.state ===
        'active'
    ) {
      // Ask the target to publish, and remember who asked: the bundle is pushed to them
      // when it lands (deliverToWaiter).
      await this.prekeyRepo.markWaiting(
        dto.chatId,
        dto.targetParticipantId,
        dto.requesterParticipantId,
        client.data.chatEndsAt ?? Date.now(),
      );
      // Rebuilt without any count: only the server's own counts are relayed.
      this.askToPublish({
        v: 1,
        chatId: dto.chatId,
        requesterParticipantId: dto.requesterParticipantId,
        targetParticipantId: dto.targetParticipantId,
      });
    }
    client.emit(ChatEvents.PrekeyBundleResponse, response);
  }

  /** Relays a bundle request to the target's sockets: they publish (and top up OTPs). */
  private askToPublish(req: PrekeyBundleRequestPayload): void {
    const payload: PrekeyBundleRequestPayload = {
      v: 1,
      chatId: req.chatId,
      requesterParticipantId: req.requesterParticipantId,
      targetParticipantId: req.targetParticipantId,
      ...(req.remainingOtpCount !== undefined
        ? { remainingOtpCount: req.remainingOtpCount }
        : {}),
    };
    for (const sid of this.presence.socketIds(
      req.chatId,
      req.targetParticipantId,
    ))
      this.server.to(sid).emit(ChatEvents.PrekeyBundleRequest, payload);
  }

  /**
   * A bundle response for `requester`, only while `target` holds an active seat (C8). Pops
   * one OTP when a bundle exists (best-effort 4-DH; an empty pool means 3-DH, SPEC §5.4).
   */
  private async bundleResponse(
    chatId: ChatId,
    requester: ParticipantId,
    target: ParticipantId,
  ): Promise<PrekeyBundleResponsePayloadV2> {
    const seat = await this.seats.get(chatId, target);
    const stored =
      seat?.state === 'active'
        ? await this.prekeyRepo.get(chatId, target)
        : null;
    const otp = stored ? await this.otpRepo.popOne(chatId, target) : null;
    if (stored && !otp) this.metrics.e2eeOpkMissingTotal.inc();
    const remainingOtpCount = stored
      ? await this.otpRepo.count(chatId, target)
      : 0;
    // The target never sees pops, so it can't tell its pool is draining: tell it (COR-6),
    // once on crossing the watermark and once when empty, not on every pop.
    if (
      otp &&
      (remainingOtpCount === OTP_WATERMARK - 1 || remainingOtpCount === 0)
    )
      this.askToPublish({
        v: 1,
        chatId,
        requesterParticipantId: requester,
        targetParticipantId: target,
        remainingOtpCount,
      });
    return {
      v: 2,
      chatId,
      requesterParticipantId: requester,
      targetParticipantId: target,
      found: Boolean(stored),
      ...(stored
        ? {
            bundle: {
              ...stored.bundle,
              ...(otp ? { otp: { otpId: otp.otpId, pk: otp.pk } } : {}),
            },
          }
        : {}),
      remainingOtpCount,
    };
  }

  /** Pushes `target`'s new bundle to whoever asked for it before it existed. */
  private async deliverToWaiter(
    chatId: ChatId,
    target: ParticipantId,
  ): Promise<void> {
    if (!(await this.prekeyRepo.get(chatId, target))) return;
    const requester = await this.prekeyRepo.takeWaiting(chatId, target);
    if (!requester) return;
    const response = await this.bundleResponse(chatId, requester, target);
    for (const sid of this.presence.socketIds(chatId, requester))
      this.server.to(sid).emit(ChatEvents.PrekeyBundleResponse, response);
  }

  // ── Relays ─────────────────────────────────────────────────────────────────

  private async relayTyping(
    client: ChatSocket,
    raw: unknown,
    event: typeof ChatEvents.TypingStart | typeof ChatEvents.TypingStop,
  ): Promise<void> {
    const seat = this.seated(client);
    if (!seat) return;
    if (!(await this.wsAllow(client, event, { limit: 20, windowMs: 10_000 })))
      return;
    let dto: TypingDto;
    try {
      dto = await this.validateDto(raw, TypingDto);
    } catch {
      return this.refuse(client, 'BAD_PAYLOAD');
    }
    if (dto.chatId !== seat.chatId || dto.participantId !== seat.participantId)
      return this.refuse(client, 'BAD_PAYLOAD');
    const payload: TypingPayload = {
      chatId: dto.chatId,
      participantId: dto.participantId,
    };
    client.to(chatRoom(dto.chatId)).emit(event, payload);
  }

  @SubscribeMessage(ChatEvents.TypingStart)
  onTypingStart(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    return this.relayTyping(client, raw, ChatEvents.TypingStart);
  }

  @SubscribeMessage(ChatEvents.TypingStop)
  onTypingStop(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    return this.relayTyping(client, raw, ChatEvents.TypingStop);
  }

  @SubscribeMessage(ChatEvents.MessageSeen)
  async onMessageSeen(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    const seat = this.seated(client);
    if (!seat) return;
    if (
      !(await this.wsAllow(client, ChatEvents.MessageSeen, {
        limit: 60,
        windowMs: 60_000,
      }))
    )
      return;
    let dto: MessageSeenDto;
    try {
      dto = await this.validateDto(raw, MessageSeenDto);
    } catch {
      return this.refuse(client, 'BAD_PAYLOAD');
    }
    if (dto.chatId !== seat.chatId) return this.refuse(client, 'BAD_PAYLOAD');
    const payload: MessageSeenPayloadV1 = {
      chatId: dto.chatId,
      messageId: dto.messageId,
      seenAt: dto.seenAt,
    };
    client.to(chatRoom(dto.chatId)).emit(ChatEvents.MessageSeen, payload);
  }

  @SubscribeMessage(ChatEvents.SetNickname)
  async onSetNickname(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    const seat = this.seated(client);
    if (!seat) return;
    if (
      !(await this.wsAllow(client, ChatEvents.SetNickname, {
        limit: 10,
        windowMs: 60_000,
      }))
    )
      return;
    let dto: SetNicknameDto;
    try {
      dto = await this.validateDto(raw, SetNicknameDto);
    } catch {
      return this.refuse(client, 'BAD_PAYLOAD');
    }
    if (dto.chatId !== seat.chatId || dto.participantId !== seat.participantId)
      return this.refuse(client, 'BAD_PAYLOAD');
    // A write racing the chat's end would outlive it.
    if (!(await this.seats.isOpen(seat.chatId))) return;
    await this.seats.setNickname(
      dto.chatId,
      dto.participantId,
      dto.nickname,
      client.data.chatEndsAt ?? Date.now(),
    );
    const payload: NicknameUpdatedPayload = {
      chatId: dto.chatId,
      participantId: dto.participantId,
      nickname: dto.nickname,
    };
    this.server
      .to(chatRoom(dto.chatId))
      .emit(ChatEvents.NicknameUpdated, payload);
  }
}
