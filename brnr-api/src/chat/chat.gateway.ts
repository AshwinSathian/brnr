import type {
  ChatId,
  ErrorPayload,
  MessageEnvelope,
  MessageSeenPayloadV1,
  NicknameUpdatedPayload,
  ParticipantId,
  ParticipantJoinedPayload,
  ReportConcernPayload,
  TypingPayload,
} from '@brnr/contracts';
import {
  ChatEvents,
  DeleteCapabilityErrorCode,
  type ReportAckPayload,
  DevicePlatform,
  E2EE_PROTOCOL,
  type OneTimePrekeyPublic,
  type PrekeyBundleResponsePayloadV2,
  MESSAGE_TTL_SEC,
  MessageBodyType,
} from '@brnr/contracts';
import {
  ArgumentMetadata,
  BadRequestException,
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
import type { DefaultEventsMap, Server, Socket } from 'socket.io';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import { DeviceRepo } from '../devices/repos/device.repo';
import {
  ChatFrozenError,
  ChatWipedError,
  DeleteCapabilityInvalidError,
  DeleteCapabilityMissingError,
  DeleteForbiddenError,
  MessageStoreService,
} from '../messages/message-store.service';
import { MetricsService } from '../metrics/metrics.service';
import { ChatRosterRepo } from '../presence/chat-roster.repo';
import { PresenceRegistry } from '../presence/presence.registry';
import { PushService } from '../push/push.service';
import {
  isAcceptableE2eeBody,
  isValidOtpPublic,
  verifiedPublishedBundle,
} from './e2ee';
import { OneTimePrekeyRepo } from './one-time-prekey.repo';
import { PrekeyBundleRepo } from './prekey-bundle.repo';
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

function isDevicePlatform(v: unknown): v is DevicePlatform {
  return (
    v === DevicePlatform.Android ||
    v === DevicePlatform.Ios ||
    v === DevicePlatform.Web
  );
}

type SocketData = {
  userId?: string;
  deviceId?: string;
  participantId?: string;
  chatId?: string;
  disconnectReason?: string;
};

type ChatSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  SocketData
>;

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
export class ChatGateway {
  @WebSocketServer()
  server!: Server;

  private readonly wsValidation = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });

  /**
   * Minimal WebSocket abuse protection.
   * ThrottlerGuard is HTTP-centric; Socket.IO events are rate-limited here.
   * In-memory + per-process only (good enough for v1 / single instance).
   */
  private readonly wsRate = new Map<
    string,
    { windowMs: number; resetAt: number; count: number }
  >();

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly devices: DeviceRepo,
    private readonly store: MessageStoreService,
    private readonly logger: AppLogger,
    private readonly presence: PresenceRegistry,
    private readonly roster: ChatRosterRepo,
    private readonly push: PushService,
    private readonly prekeyRepo: PrekeyBundleRepo,
    private readonly otpRepo: OneTimePrekeyRepo,
    private readonly metrics: MetricsService,
    private readonly redis: RedisService,
  ) {}

  private wsKey(client: ChatSocket, event: string): string {
    const participantId = client.data.participantId;
    const deviceId = client.data.deviceId;
    const userId = client.data.userId;
    const ip = client.handshake.address;
    // Prefer stable authenticated identity; fall back to socket/ip for hello.
    return `${event}:${participantId ?? deviceId ?? userId ?? client.id}:${ip ?? 'unknown'}`;
  }

  private wsAllow(
    client: ChatSocket,
    event: string,
    opts: { limit: number; windowMs: number },
  ): boolean {
    const key = this.wsKey(client, event);
    const now = Date.now();
    const existing = this.wsRate.get(key);

    // Opportunistic cleanup (bounded by usage patterns)
    if (existing && now > existing.resetAt) {
      this.wsRate.delete(key);
    }

    const bucket = this.wsRate.get(key);
    if (!bucket) {
      this.wsRate.set(key, {
        windowMs: opts.windowMs,
        resetAt: now + opts.windowMs,
        count: 1,
      });
      return true;
    }

    bucket.count += 1;
    if (bucket.count <= opts.limit) return true;

    const payload: ErrorPayload = {
      code: 'RATE_LIMITED',
      message: 'Too many requests',
    };
    client.emit(ChatEvents.Error, payload);
    return false;
  }

  handleConnection(client: ChatSocket): void {
    this.metrics.wsConnectionsActive.inc();
    this.logger.log('ws_connected', { sid: client.id, nsp: client.nsp.name });

    // Disconnect sockets that never authenticate within 10 seconds.
    const helloTimeout = setTimeout(() => {
      if (!client.data.userId) {
        this.disconnectWithReason(client, 'hello_timeout');
      }
    }, 10_000);
    client.once('disconnect', () => clearTimeout(helloTimeout));
  }

  handleDisconnect(client: ChatSocket): void {
    this.metrics.wsConnectionsActive.dec();
    this.presence.unregisterSocket(client.id);
    this.evictRateLimitEntries(client);
    this.logger.log('ws_disconnected', {
      sid: client.id,
      nsp: client.nsp.name,
      chatId: client.data.chatId ?? null,
      participantId: client.data.participantId ?? null,
      reason: client.data.disconnectReason ?? null,
    });

    if (client.data.chatId) {
      void this.maybeSessionExpire(client.data.chatId);
    }
  }

  /**
   * Force-disconnects every socket currently in a chat room, except the
   * blocker's own live socket(s) — called by BlockService once a chat has
   * been frozen server-side. Mirrors the fetchSockets()-based sweep already
   * used by maybeSessionExpire/onPanicWipe.
   */
  async disconnectRoomExcept(
    chatId: string,
    exceptParticipantId: string,
  ): Promise<void> {
    const room = `chat:${chatId}`;
    const exemptSocketIds = new Set(
      this.presence.getSocketIdsForParticipant(chatId, exceptParticipantId),
    );

    const sockets = await this.server.in(room).fetchSockets();
    for (const sock of sockets) {
      if (exemptSocketIds.has(sock.id)) continue;
      try {
        const payload: ErrorPayload = {
          code: 'CHAT_FROZEN',
          message: 'This chat has been blocked.',
        };
        sock.emit(ChatEvents.Error, payload);
        sock.disconnect(true);
      } catch {
        // ignore — socket may already be gone
      }
    }
  }

  private async maybeSessionExpire(chatId: string): Promise<void> {
    try {
      const isSession = await this.store.isChatSessionTtl(chatId);
      if (!isSession) return;
      const room = `chat:${chatId}`;
      const sockets = await this.server.in(room).fetchSockets();
      if (sockets.length > 0) return;
      await this.store.sessionExpire(chatId);
    } catch (err) {
      this.logger.warn('ws_session_expire_failed', {
        chatId,
        error: err instanceof Error ? err.message : 'unknown',
      });
    }
  }

  /**
   * Eagerly remove all wsRate entries keyed to this socket's identity on disconnect.
   * Prevents unbounded Map growth under frequent connect/disconnect churn.
   */
  private evictRateLimitEntries(client: ChatSocket): void {
    const ip = client.handshake.address ?? 'unknown';
    const identity =
      client.data.participantId ??
      client.data.deviceId ??
      client.data.userId ??
      client.id;
    const prefix = `:${identity}:${ip}`;

    for (const key of this.wsRate.keys()) {
      if (key.endsWith(prefix)) {
        this.wsRate.delete(key);
      }
    }
  }

  private summarizePayloadKeys(raw: unknown): string[] {
    if (!isObject(raw)) return [];
    return Object.keys(raw).sort();
  }

  private summarizeValidationError(err: unknown): {
    error: string;
    details: string[];
  } {
    const fallback = {
      error: err instanceof Error ? err.message : 'validation_failed',
      details: [] as string[],
    };

    if (!(err instanceof BadRequestException)) {
      return fallback;
    }

    const response = err.getResponse();
    if (!isObject(response)) {
      return fallback;
    }

    const messageUnknown = response.message;
    if (!Array.isArray(messageUnknown)) {
      return fallback;
    }

    const details = messageUnknown
      .filter((item): item is string => typeof item === 'string')
      .slice(0, 10);

    if (details.length === 0) {
      return fallback;
    }

    return {
      error: 'bad_payload',
      details,
    };
  }

  private disconnectWithReason(
    client: ChatSocket,
    reason: string,
    context?: Record<string, unknown>,
  ): void {
    client.data.disconnectReason = reason;
    this.logger.warn('ws_disconnect_initiated', {
      sid: client.id,
      nsp: client.nsp.name,
      reason,
      ...(context ?? {}),
    });
    client.disconnect(true);
  }

  private emitBadPayload(client: ChatSocket, ack?: (x: unknown) => void): void {
    const payload: ErrorPayload = {
      code: 'BAD_PAYLOAD',
      message: 'Invalid payload',
    };
    client.emit(ChatEvents.Error, payload);
    ack?.(payload);
  }

  private emitUnauth(client: ChatSocket, ack?: (x: unknown) => void): void {
    const payload: ErrorPayload = {
      code: 'UNAUTHENTICATED',
      message: 'Unauthenticated',
    };
    client.emit(ChatEvents.Error, payload);
    ack?.(payload);
  }

  private emitChatWipedError(
    client: ChatSocket,
    ack?: (x: unknown) => void,
  ): void {
    const payload: ErrorPayload = {
      code: 'CHAT_WIPED',
      message: 'Chat has been wiped',
    };
    client.emit(ChatEvents.Error, payload);
    ack?.(payload);
  }

  private emitChatFullError(
    client: ChatSocket,
    ack?: (x: unknown) => void,
  ): void {
    const payload: ErrorPayload = {
      code: 'CHAT_FULL',
      message: 'This chat already has two participants.',
    };
    client.emit(ChatEvents.Error, payload);
    ack?.(payload);
  }

  private emitChatFrozenError(
    client: ChatSocket,
    ack?: (x: unknown) => void,
  ): void {
    const payload: ErrorPayload = {
      code: 'CHAT_FROZEN',
      message: 'This chat has been blocked.',
    };
    client.emit(ChatEvents.Error, payload);
    ack?.(payload);
  }

  private emitInternal(client: ChatSocket, ack?: (x: unknown) => void): void {
    const payload: ErrorPayload = {
      code: 'INTERNAL',
      message: 'Internal error',
    };
    client.emit(ChatEvents.Error, payload);
    ack?.(payload);
  }

  private async validateDto<T>(raw: unknown, cls: new () => T): Promise<T> {
    const meta: ArgumentMetadata = {
      type: 'body',
      metatype: cls,
      data: '',
    };

    return (await this.wsValidation.transform(raw, meta)) as T;
  }

  @SubscribeMessage(ChatEvents.ClientHello)
  async onClientHello(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    if (
      !this.wsAllow(client, ChatEvents.ClientHello, {
        limit: 20,
        windowMs: 60_000,
      })
    ) {
      this.disconnectWithReason(client, 'hello_rate_limited');
      return;
    }

    // Single cutover (plan §8.7): a client that does not speak E2EE protocol 2 is an old
    // build. DEVICE_NOT_REGISTERED is the code whose text both v1 clients already render
    // (web maps it to "please reload"; mobile shows the message), so it is reused here.
    if (!isObject(raw) || raw.e2eeProtocol !== E2EE_PROTOCOL) {
      this.logger.warn('ws_hello_protocol_outdated', {
        sid: client.id,
        nsp: client.nsp.name,
      });
      const payload: ErrorPayload = {
        code: 'DEVICE_NOT_REGISTERED',
        message:
          'This version of BRNR is no longer supported. Please update the app.',
      };
      client.emit(ChatEvents.Error, payload);
      this.disconnectWithReason(client, 'hello_protocol_outdated');
      return;
    }

    let dto: ClientHelloDto;
    try {
      dto = await this.validateDto(raw, ClientHelloDto);
    } catch (err) {
      const v = this.summarizeValidationError(err);
      this.logger.warn('ws_hello_bad_payload', {
        sid: client.id,
        nsp: client.nsp.name,
        error: v.error,
        details: v.details,
        payloadKeys: this.summarizePayloadKeys(raw),
      });
      this.emitBadPayload(client);
      this.disconnectWithReason(client, 'hello_bad_payload');
      return;
    }

    // SPEC §5.4 on upload: strict parse, both signatures, bound to the hello's device.
    if (
      dto.e2eeDeviceBundle !== undefined &&
      verifiedPublishedBundle(dto.e2eeDeviceBundle, dto.deviceId) === null
    ) {
      this.logger.warn('ws_hello_bad_payload', {
        sid: client.id,
        nsp: client.nsp.name,
        error: 'e2ee_bundle_invalid',
      });
      this.emitBadPayload(client);
      this.disconnectWithReason(client, 'hello_bad_payload');
      return;
    }

    const secretRaw: unknown = this.config.get('JWT_ACCESS_SECRET');
    if (typeof secretRaw !== 'string' || secretRaw.length === 0) {
      this.logger.warn('ws_hello_unauth', {
        sid: client.id,
        nsp: client.nsp.name,
        reason: 'missing_jwt_secret',
      });
      this.emitUnauth(client);
      this.disconnectWithReason(client, 'hello_missing_jwt_secret');
      return;
    }

    let decodedUnknown: unknown;
    try {
      decodedUnknown = this.jwt.verify(dto.accessToken, { secret: secretRaw });
    } catch {
      this.logger.warn('ws_hello_unauth', {
        sid: client.id,
        nsp: client.nsp.name,
        reason: 'jwt_verify_failed',
      });
      this.emitUnauth(client);
      this.disconnectWithReason(client, 'hello_jwt_verify_failed');
      return;
    }

    if (!isObject(decodedUnknown)) {
      this.logger.warn('ws_hello_bad_decoded_jwt', {
        sid: client.id,
        nsp: client.nsp.name,
        reason: 'decoded_not_object',
      });
      this.emitUnauth(client);
      this.disconnectWithReason(client, 'hello_bad_decoded_jwt');
      return;
    }

    const sub: unknown = decodedUnknown.sub;
    if (typeof sub !== 'string') {
      this.logger.warn('ws_hello_bad_decoded_jwt', {
        sid: client.id,
        nsp: client.nsp.name,
        reason: 'missing_sub',
      });
      this.emitUnauth(client);
      this.disconnectWithReason(client, 'hello_missing_sub');
      return;
    }

    const userId = sub;

    const deviceUnknown: unknown = await this.devices.getByUserDevice(
      userId,
      dto.deviceId,
    );

    const isRevoked =
      isObject(deviceUnknown) &&
      'revoked' in deviceUnknown &&
      deviceUnknown.revoked === true;

    if (
      !isObject(deviceUnknown) ||
      !('platform' in deviceUnknown) ||
      !isDevicePlatform(deviceUnknown.platform) ||
      isRevoked
    ) {
      // L-1: a revoked device is rejected identically to an unregistered
      // one (same error code, same disconnect path) — the client learns
      // nothing beyond "this device can't proceed."
      this.logger.warn('ws_hello_device_not_registered', {
        sid: client.id,
        nsp: client.nsp.name,
        userId,
        deviceId: dto.deviceId,
        chatId: dto.chatId,
        revoked: isRevoked,
      });
      const payload: ErrorPayload = {
        code: 'DEVICE_NOT_REGISTERED',
        message: 'Device not registered',
      };
      client.emit(ChatEvents.Error, payload);
      this.disconnectWithReason(client, 'hello_device_not_registered', {
        userId,
        deviceId: dto.deviceId,
        chatId: dto.chatId,
      });
      return;
    }

    const platform = deviceUnknown.platform;

    if (await this.store.isChatFrozen(dto.chatId)) {
      this.logger.warn('ws_hello_chat_frozen', {
        sid: client.id,
        nsp: client.nsp.name,
        userId,
        deviceId: dto.deviceId,
        chatId: dto.chatId,
      });
      this.emitChatFrozenError(client);
      this.disconnectWithReason(client, 'hello_chat_frozen', {
        userId,
        deviceId: dto.deviceId,
        chatId: dto.chatId,
      });
      return;
    }

    // Continuity is keyed on deviceId, not userId: userId is a session-scoped
    // burner identity (sessionStorage-backed) that churns on every browser
    // restart, while deviceId is the durable, IndexedDB-backed identity that
    // survives one. Comparing userId here would spuriously reject a same-
    // device rejoin after a tab/browser restart. deviceId was already
    // independently verified against DeviceRepo above (hello_device_not_registered).
    const existingParticipant = await this.roster.getByParticipantId(
      dto.chatId,
      dto.participantId,
    );
    if (existingParticipant && existingParticipant.deviceId !== dto.deviceId) {
      this.logger.warn('ws_hello_participant_conflict', {
        sid: client.id,
        nsp: client.nsp.name,
        chatId: dto.chatId,
        participantId: dto.participantId,
      });
      this.emitBadPayload(client);
      this.disconnectWithReason(client, 'hello_participant_conflict');
      return;
    }

    // Capture pre-join roster to use for both the limit check and the join broadcast.
    const preJoinEntries = await this.roster.list(dto.chatId);
    const isFirstParticipant = preJoinEntries.length === 0;
    const distinctUserIds = new Set(preJoinEntries.map((e) => e.userId));
    if (distinctUserIds.size >= 2 && !distinctUserIds.has(userId)) {
      this.logger.warn('ws_hello_chat_full', {
        sid: client.id,
        nsp: client.nsp.name,
        chatId: dto.chatId,
        userId,
      });
      this.emitChatFullError(client);
      this.disconnectWithReason(client, 'hello_chat_full', {
        chatId: dto.chatId,
      });
      return;
    }

    client.data.userId = userId;
    client.data.deviceId = dto.deviceId;
    client.data.participantId = dto.participantId;
    client.data.chatId = dto.chatId;

    const room = `chat:${dto.chatId}`;
    await client.join(room);

    // Epic 4: roster + presence
    const joinedAt = Date.now();
    await this.roster.upsert(dto.chatId, {
      participantId: dto.participantId,
      joinedAt,
      e2eeBundleAvailable: Boolean(dto.e2eeDeviceBundle),
      userId,
      deviceId: dto.deviceId,
      platform,
    });

    if (isFirstParticipant && dto.chatTtl) {
      await this.store.setChatTtl(dto.chatId, dto.chatTtl);
    }

    this.presence.register({
      socketId: client.id,
      chatId: dto.chatId,
      participantId: dto.participantId,
    });

    try {
      await this.store.ensureChatNotWiped(dto.chatId);
    } catch (err) {
      if (err instanceof ChatWipedError) {
        this.logger.warn('ws_hello_chat_wiped', {
          sid: client.id,
          nsp: client.nsp.name,
          userId,
          deviceId: dto.deviceId,
          chatId: dto.chatId,
        });
        this.emitChatWipedError(client);
        this.disconnectWithReason(client, 'hello_chat_wiped', {
          userId,
          deviceId: dto.deviceId,
          chatId: dto.chatId,
        });
        return;
      }
      throw err;
    }

    const sync = await this.store.sync(dto.chatId, dto.since, 50);

    client.emit(ChatEvents.ServerHello, {
      ok: true,
      self: {
        participantId: dto.participantId,
        joinedAt,
        e2eeBundleAvailable: Boolean(dto.e2eeDeviceBundle),
      },
      roster: await this.roster.listPublic(dto.chatId),
      sync,
      chatTtl: await this.store.getChatTtlOption(dto.chatId),
    });

    this.logger.log('ws_hello_ok', {
      chatId: dto.chatId,
      participantId: dto.participantId,
      sinceProvided: Boolean(dto.since),
      syncCount: sync.messages.length,
      tombCount: sync.tombstones.length,
    });

    // Notify existing participants when a genuinely new user joins.
    // A "new user" means their userId was not present in the roster before this join.
    const isFirstJoinForUser = !distinctUserIds.has(userId);
    if (isFirstJoinForUser) {
      const joinPayload: ParticipantJoinedPayload = {
        chatId: dto.chatId,
        participant: {
          participantId: dto.participantId,
          joinedAt,
          e2eeBundleAvailable: Boolean(dto.e2eeDeviceBundle),
        },
      };
      client.to(room).emit(ChatEvents.ParticipantJoined, joinPayload);
    }
  }

  @SubscribeMessage(ChatEvents.SendMessage)
  async onSendMessage(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    @Ack() ack?: (x: unknown) => void,
  ): Promise<void> {
    try {
      const rawObj = isObject(raw) ? raw : null;
      const providedClientMessageId =
        rawObj && typeof rawObj.clientMessageId === 'string'
          ? rawObj.clientMessageId
          : undefined;

      let dto: SendMessageDto;
      try {
        dto = await this.validateDto(raw, SendMessageDto);
      } catch (err) {
        const v = this.summarizeValidationError(err);
        this.logger.warn('ws_send_bad_payload', {
          sid: client.id,
          nsp: client.nsp.name,
          error: v.error,
          details: v.details,
          payloadKeys: this.summarizePayloadKeys(raw),
        });
        this.emitBadPayload(client, ack);
        return;
      }

      if (
        !client.data.userId ||
        !client.data.deviceId ||
        !client.data.participantId ||
        !client.data.chatId
      ) {
        this.logger.warn('ws_send_unauth', {
          sid: client.id,
          nsp: client.nsp.name,
          hasUserId: Boolean(client.data.userId),
          hasDeviceId: Boolean(client.data.deviceId),
          hasParticipantId: Boolean(client.data.participantId),
          hasChatId: Boolean(client.data.chatId),
        });
        this.emitUnauth(client, ack);
        return;
      }

      if (dto.chatId !== client.data.chatId) {
        this.logger.warn('ws_send_bad_chat_context', {
          sid: client.id,
          nsp: client.nsp.name,
          socketChatId: client.data.chatId,
          payloadChatId: dto.chatId,
          deviceId: client.data.deviceId,
        });
        ack?.({ ok: false, code: 'BAD_CHAT_CONTEXT' });
        return;
      }

      // Per-device send abuse protection (roughly: 1 msg / 2s sustained).
      if (
        !this.wsAllow(client, ChatEvents.SendMessage, {
          limit: 30,
          windowMs: 60_000,
        })
      ) {
        ack?.({ ok: false, code: 'RATE_LIMITED' });
        return;
      }

      const messageId = randomUUID();

      const bodyType = dto.bodyType ?? MessageBodyType.Plaintext;
      const body = dto.body;
      // E2EE protocol v2 only: a plaintext body cannot be authenticated by the receiver, and
      // accepting one would let a server or client downgrade a chat (plan §8.7).
      if (bodyType !== MessageBodyType.E2EE) {
        this.emitBadPayload(client, ack);
        return;
      }
      if (!isAcceptableE2eeBody(body, dto.chatId, client.data.deviceId)) {
        this.logger.warn('ws_send_bad_payload', {
          sid: client.id,
          nsp: client.nsp.name,
          error: 'e2ee_body_not_canonical_v2',
          payloadKeys: this.summarizePayloadKeys(raw),
        });
        this.emitBadPayload(client, ack);
        return;
      }

      // E2EE bodies carry no length bucket: the padded ciphertext already fixes it, and a
      // client-supplied value is never relayed.
      const announcedPlaintextLenBucket: MessageEnvelope['plaintextLenBucket'] =
        undefined;

      const env: MessageEnvelope = {
        messageId,
        chatId: dto.chatId,
        senderDeviceId: client.data.deviceId,
        createdAt: dto.createdAt,
        ttlSec: 0,
        bodyType,
        body,
        plaintextLenBucket: announcedPlaintextLenBucket,
        ...(dto.burnAfterReading === true ? { burnAfterReading: true } : {}),
      };

      let storedTtlSec: number = MESSAGE_TTL_SEC;
      try {
        const stored = await this.store.putMessage(env, {
          deleteTokenHash: dto.deleteTokenHash,
        });
        storedTtlSec = stored.ttlSec;
      } catch (err) {
        if (err instanceof ChatWipedError) {
          this.emitChatWipedError(client, ack);
          return;
        }
        if (err instanceof ChatFrozenError) {
          this.emitChatFrozenError(client, ack);
          return;
        }
        this.logger.error(
          'ws_send_store_failed',
          err instanceof Error ? err.stack : undefined,
          {
            sid: client.id,
            nsp: client.nsp.name,
            chatId: dto.chatId,
            deviceId: client.data.deviceId,
            bodyType,
            hasPlaintextLenBucket:
              typeof announcedPlaintextLenBucket === 'number',
          },
        );
        this.emitInternal(client, ack);
        return;
      }

      const room = `chat:${dto.chatId}`;

      // Sender gets correlation id (if provided) so they can reconcile pending bubble.
      if (providedClientMessageId) {
        client.emit(ChatEvents.MessageCreated, {
          ...env,
          clientMessageId: providedClientMessageId,
        });
      } else {
        client.emit(ChatEvents.MessageCreated, env);
      }

      // Everyone else in the room must not receive the correlation id.
      client.to(room).emit(ChatEvents.MessageCreated, env);

      const offline = await this.presence.getOfflineTargets(
        dto.chatId,
        client.data.participantId,
      );

      if (offline.length > 0) {
        void this.push.wakeUpOfflineTargets(
          offline.map((t) => ({
            userId: t.userId,
            deviceId: t.deviceId,
            platform: t.platform,
          })),
        );
      }

      ack?.({
        ok: true,
        messageId,
        createdAt: env.createdAt,
        ttlSec: storedTtlSec,
      });

      this.metrics.messagesSentTotal.inc();

      this.logger.log('ws_message_stored_broadcast', {
        chatId: dto.chatId,
        messageId,
        senderDeviceId: client.data.deviceId,
        bodyType,
        offlineTargets: offline.length,
      });
    } catch (err) {
      this.logger.error(
        'ws_send_unexpected_failure',
        err instanceof Error ? err.stack : undefined,
        {
          sid: client.id,
          nsp: client.nsp.name,
          payloadKeys: this.summarizePayloadKeys(raw),
        },
      );
      this.emitInternal(client, ack);
      return;
    }
  }

  @SubscribeMessage(ChatEvents.PanicWipe)
  async onPanicWipe(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    @Ack() ack?: (x: unknown) => void,
  ): Promise<void> {
    if (!client.data.chatId || !client.data.deviceId) {
      this.emitUnauth(client);
      ack?.({ ok: false, code: 'UNAUTHENTICATED' });
      return;
    }

    const chatId = client.data.chatId;
    const room = `chat:${chatId}`;

    // Replay protection: if a nonce is provided, ensure it hasn't been used before
    if (
      isObject(raw) &&
      typeof raw.nonce === 'string' &&
      raw.nonce.length > 0
    ) {
      const nonceKey = `brnr:panic_nonce:${chatId}:${raw.nonce}`;
      const stored = !(await this.redis.setNx(nonceKey, '1', 86400));
      if (stored) {
        const payload: ErrorPayload = {
          code: 'NONCE_REUSED',
          message: 'Action already performed',
        };
        client.emit(ChatEvents.Error, payload);
        ack?.({ ok: false, code: 'NONCE_REUSED' });
        return;
      }
    }

    try {
      await this.store.panicWipe(chatId);
    } catch (err) {
      this.logger.error(
        'ws_panic_wipe_failed',
        err instanceof Error ? err.stack : undefined,
        { chatId },
      );
      ack?.({ ok: false, code: 'INTERNAL' });
      return;
    }

    this.server.to(room).emit(ChatEvents.ChatWiped, { chatId });

    const sockets = await this.server.in(room).fetchSockets();
    for (const sock of sockets) {
      try {
        sock.disconnect(true);
      } catch {
        // ignore
      }
    }

    ack?.({ ok: true });
    this.metrics.wipesTotal.inc();
    this.logger.log('ws_chat_wiped', {
      chatId,
      requesterDeviceId: client.data.deviceId,
    });
  }

  @SubscribeMessage(ChatEvents.DeleteMessage)
  async onDeleteMessage(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    @Ack() ack?: (x: unknown) => void,
  ): Promise<void> {
    try {
      if (
        !this.wsAllow(client, ChatEvents.DeleteMessage, {
          limit: 60,
          windowMs: 60_000,
        })
      ) {
        ack?.({ ok: false, code: 'RATE_LIMITED' });
        return;
      }

      let dto: DeleteMessageDto;
      try {
        dto = await this.validateDto(raw, DeleteMessageDto);
      } catch {
        this.emitBadPayload(client, ack);
        return;
      }

      if (!client.data.deviceId || !client.data.chatId) {
        this.emitUnauth(client, ack);
        return;
      }

      if (dto.chatId !== client.data.chatId) {
        ack?.({ ok: false, code: 'BAD_CHAT_CONTEXT' });
        return;
      }

      let tomb: import('@brnr/contracts').DeleteEnvelope;
      try {
        tomb = await this.store.deleteMessage(dto.chatId, dto.messageId, {
          deleteToken: dto.deleteToken,
          requesterDeviceId: client.data.deviceId,
        });
      } catch (err) {
        if (err instanceof ChatWipedError) {
          this.emitChatWipedError(client, ack);
          return;
        }
        if (err instanceof DeleteCapabilityMissingError) {
          ack?.({ ok: false, code: DeleteCapabilityErrorCode.Missing });
          return;
        }
        if (err instanceof DeleteCapabilityInvalidError) {
          ack?.({ ok: false, code: DeleteCapabilityErrorCode.Invalid });
          return;
        }
        if (err instanceof DeleteForbiddenError) {
          ack?.({ ok: false, code: 'FORBIDDEN' });
          return;
        }
        throw err;
      }

      const room = `chat:${dto.chatId}`;
      this.server.to(room).emit(ChatEvents.MessageDeleted, tomb);

      ack?.({ ok: true });

      this.logger.log('ws_message_deleted', {
        chatId: dto.chatId,
        messageId: dto.messageId,
        requesterDeviceId: client.data.deviceId,
      });
    } catch (err) {
      this.logger.error(
        'ws_delete_unexpected_failure',
        err instanceof Error ? err.stack : undefined,
        {
          sid: client.id,
          nsp: client.nsp.name,
          payloadKeys: this.summarizePayloadKeys(raw),
        },
      );
      this.emitInternal(client, ack);
      return;
    }
  }

  @SubscribeMessage(ChatEvents.PrekeyBundlePublish)
  async onPrekeyBundlePublish(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    if (
      !this.wsAllow(client, ChatEvents.PrekeyBundlePublish, {
        limit: 60,
        windowMs: 60_000,
      })
    ) {
      return;
    }

    let dto: PrekeyBundlePublishDto;
    try {
      dto = await this.validateDto(raw, PrekeyBundlePublishDto);
    } catch {
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.participantId || !client.data.chatId) {
      this.emitUnauth(client);
      return;
    }

    if (
      dto.chatId !== client.data.chatId ||
      dto.participantId !== client.data.participantId
    ) {
      this.emitBadPayload(client);
      return;
    }

    // M-1: reject (not silently drop) a bundle that fails @brnr/e2ee's strict parse or
    // either signature, carries an OTP, or names another device, before it ever reaches
    // PrekeyBundleRepo.upsert / Redis (SPEC §5.4).
    const bundle = client.data.deviceId
      ? verifiedPublishedBundle(dto.bundle, client.data.deviceId)
      : null;
    if (bundle === null) {
      this.logger.warn('ws_prekey_bundle_invalid_signature', {
        sid: client.id,
        nsp: client.nsp.name,
        chatId: dto.chatId,
        participantId: dto.participantId,
      });
      this.emitBadPayload(client);
      return;
    }

    await this.prekeyRepo.upsert(dto.chatId, dto.participantId, bundle);
    // Prefer to answer a waiter once OTPs exist, so it gets a 4-DH bundle; OTPs normally
    // follow this publish, and onOneTimePrekeysPublish delivers then.
    if ((await this.otpRepo.count(dto.chatId, dto.participantId)) > 0) {
      await this.deliverToWaiter(dto.chatId, dto.participantId);
    }
  }

  @SubscribeMessage(ChatEvents.OneTimePrekeysPublish)
  async onOneTimePrekeysPublish(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    if (
      !this.wsAllow(client, ChatEvents.OneTimePrekeysPublish, {
        limit: 10,
        windowMs: 60_000,
      })
    ) {
      return;
    }

    let dto: OneTimePrekeysPublishDto;
    try {
      dto = await this.validateDto(raw, OneTimePrekeysPublishDto);
    } catch {
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.participantId || !client.data.chatId) {
      this.emitUnauth(client);
      return;
    }

    if (
      dto.chatId !== client.data.chatId ||
      dto.participantId !== client.data.participantId
    ) {
      this.emitBadPayload(client);
      return;
    }

    const otps: OneTimePrekeyPublic[] = dto.otps.map((o) => ({
      otpId: o.otpId,
      pk: o.pk,
    }));
    if (
      !otps.every(isValidOtpPublic) ||
      new Set(otps.map((o) => o.otpId)).size !== otps.length
    ) {
      this.emitBadPayload(client);
      return;
    }

    await this.otpRepo.publish(dto.chatId, dto.participantId, otps);
    await this.deliverToWaiter(dto.chatId, dto.participantId);
  }

  @SubscribeMessage(ChatEvents.PrekeyBundleRequest)
  async onPrekeyBundleRequest(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    if (
      !this.wsAllow(client, ChatEvents.PrekeyBundleRequest, {
        limit: 10,
        windowMs: 30_000,
      })
    ) {
      return;
    }

    let dto: PrekeyBundleRequestDto;
    try {
      dto = await this.validateDto(raw, PrekeyBundleRequestDto);
    } catch {
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.participantId || !client.data.chatId) {
      this.emitUnauth(client);
      return;
    }

    if (
      dto.chatId !== client.data.chatId ||
      dto.requesterParticipantId !== client.data.participantId
    ) {
      this.emitBadPayload(client);
      return;
    }

    const response = await this.bundleResponse(
      dto.chatId,
      dto.requesterParticipantId,
      dto.targetParticipantId,
    );

    if (!response.found) {
      // Ask the target to publish, and remember who asked: the bundle is pushed to them
      // when it lands (see deliverToWaiter). Otherwise a creator who asks the moment the
      // joiner arrives, before the joiner has published, would never get it.
      await this.prekeyRepo.markWaiting(
        dto.chatId,
        dto.targetParticipantId,
        dto.requesterParticipantId,
      );
      const targetSocketIds = this.presence.getSocketIdsForParticipant(
        dto.chatId,
        dto.targetParticipantId,
      );
      for (const socketId of targetSocketIds) {
        this.server.to(socketId).emit(ChatEvents.PrekeyBundleRequest, dto);
      }
    }
    client.emit(ChatEvents.PrekeyBundleResponse, response);
  }

  /**
   * Builds a bundle response for `requester`. Best-effort 3-DH -> 4-DH upgrade: pops one of
   * the target's OTPs when a bundle exists (never without one: the response couldn't seed a
   * handshake, and the OTP would be wasted). An empty pool just means no OTP and the 3-DH
   * fallback (SPEC §5.4).
   */
  private async bundleResponse(
    chatId: ChatId,
    requester: ParticipantId,
    target: ParticipantId,
  ): Promise<PrekeyBundleResponsePayloadV2> {
    const stored = await this.prekeyRepo.get(chatId, target);
    const otp = stored ? await this.otpRepo.popOne(chatId, target) : null;
    const remainingOtpCount = await this.otpRepo.count(chatId, target);
    if (stored && !otp) {
      this.metrics.e2eeOpkMissingTotal.inc();
    }

    // The popped OTP rides in the bundle's unsigned `otp` field (SPEC §5.4).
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

  /**
   * Pushes `target`'s bundle to a participant whose earlier request found none. Called after
   * the target publishes its bundle or OTPs. The response is the same one a fresh request
   * would get, still only for the participant who asked, so it reveals nothing new.
   */
  private async deliverToWaiter(
    chatId: ChatId,
    target: ParticipantId,
  ): Promise<void> {
    if (!(await this.prekeyRepo.get(chatId, target))) return;
    const requester = await this.prekeyRepo.takeWaiting(chatId, target);
    if (!requester) return;
    const response = await this.bundleResponse(chatId, requester, target);
    for (const socketId of this.presence.getSocketIdsForParticipant(
      chatId,
      requester,
    )) {
      this.server.to(socketId).emit(ChatEvents.PrekeyBundleResponse, response);
    }
  }

  @SubscribeMessage(ChatEvents.TypingStart)
  async onTypingStart(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    if (
      !this.wsAllow(client, ChatEvents.TypingStart, {
        limit: 20,
        windowMs: 10_000,
      })
    ) {
      return;
    }

    let dto: TypingDto;
    try {
      dto = await this.validateDto(raw, TypingDto);
    } catch {
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.participantId || !client.data.chatId) {
      this.emitUnauth(client);
      return;
    }

    if (
      dto.chatId !== client.data.chatId ||
      dto.participantId !== client.data.participantId
    ) {
      this.emitBadPayload(client);
      return;
    }

    const payload: TypingPayload = {
      chatId: dto.chatId,
      participantId: dto.participantId,
    };
    // Relay to room excluding sender — no storage, no logging of content
    client.to(`chat:${dto.chatId}`).emit(ChatEvents.TypingStart, payload);
  }

  @SubscribeMessage(ChatEvents.TypingStop)
  async onTypingStop(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    if (
      !this.wsAllow(client, ChatEvents.TypingStop, {
        limit: 20,
        windowMs: 10_000,
      })
    ) {
      return;
    }

    let dto: TypingDto;
    try {
      dto = await this.validateDto(raw, TypingDto);
    } catch {
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.participantId || !client.data.chatId) {
      this.emitUnauth(client);
      return;
    }

    if (
      dto.chatId !== client.data.chatId ||
      dto.participantId !== client.data.participantId
    ) {
      this.emitBadPayload(client);
      return;
    }

    const payload: TypingPayload = {
      chatId: dto.chatId,
      participantId: dto.participantId,
    };
    client.to(`chat:${dto.chatId}`).emit(ChatEvents.TypingStop, payload);
  }

  @SubscribeMessage(ChatEvents.MessageSeen)
  async onMessageSeen(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    if (
      !this.wsAllow(client, ChatEvents.MessageSeen, {
        limit: 60,
        windowMs: 60_000,
      })
    ) {
      return;
    }

    let dto: MessageSeenDto;
    try {
      dto = await this.validateDto(raw, MessageSeenDto);
    } catch {
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.participantId || !client.data.chatId) {
      this.emitUnauth(client);
      return;
    }

    if (dto.chatId !== client.data.chatId) {
      this.emitBadPayload(client);
      return;
    }

    const payload: MessageSeenPayloadV1 = {
      chatId: dto.chatId,
      messageId: dto.messageId,
      seenAt: dto.seenAt,
    };
    // Relay-only — no Redis write, no payload logging
    client.to(`chat:${dto.chatId}`).emit(ChatEvents.MessageSeen, payload);
  }

  @SubscribeMessage(ChatEvents.MessageBurn)
  async onMessageBurn(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    @Ack() ack?: (x: unknown) => void,
  ): Promise<void> {
    if (
      !this.wsAllow(client, ChatEvents.MessageBurn, {
        limit: 60,
        windowMs: 60_000,
      })
    ) {
      ack?.({ ok: false, code: 'RATE_LIMITED' });
      return;
    }

    let dto: MessageBurnDto;
    try {
      dto = await this.validateDto(raw, MessageBurnDto);
    } catch {
      this.emitBadPayload(client, ack);
      return;
    }

    if (!client.data.participantId || !client.data.chatId) {
      this.emitUnauth(client, ack);
      return;
    }

    if (dto.chatId !== client.data.chatId) {
      ack?.({ ok: false, code: 'BAD_CHAT_CONTEXT' });
      return;
    }

    try {
      const tomb = await this.store.burnMessage(dto.chatId, dto.messageId);
      if (tomb) {
        this.server
          .to(`chat:${dto.chatId}`)
          .emit(ChatEvents.MessageDeleted, tomb);
        this.logger.log('ws_message_burned', {
          chatId: dto.chatId,
          messageId: dto.messageId,
        });
      }
      ack?.({ ok: true });
    } catch (err) {
      this.logger.error(
        'ws_burn_unexpected_failure',
        err instanceof Error ? err.stack : undefined,
        { sid: client.id, chatId: dto.chatId, messageId: dto.messageId },
      );
      this.emitInternal(client, ack);
    }
  }

  @SubscribeMessage(ChatEvents.SetNickname)
  async onSetNickname(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    if (
      !this.wsAllow(client, ChatEvents.SetNickname, {
        limit: 10,
        windowMs: 60_000,
      })
    ) {
      return;
    }

    let dto: SetNicknameDto;
    try {
      dto = await this.validateDto(raw, SetNicknameDto);
    } catch {
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.participantId || !client.data.chatId) {
      this.emitUnauth(client);
      return;
    }

    if (
      dto.chatId !== client.data.chatId ||
      dto.participantId !== client.data.participantId
    ) {
      this.emitBadPayload(client);
      return;
    }

    await this.roster.setNickname(dto.chatId, dto.participantId, dto.nickname);

    const room = `chat:${dto.chatId}`;
    const payload: NicknameUpdatedPayload = {
      chatId: dto.chatId,
      participantId: dto.participantId,
      nickname: dto.nickname,
    };
    // Broadcast to the whole room including the sender — a second tab on
    // the same device (same participantId) should also see the update live.
    this.server.to(room).emit(ChatEvents.NicknameUpdated, payload);
  }

  @SubscribeMessage(ChatEvents.ReportConcern)
  async onReportConcern(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    @Ack() ack?: (x: unknown) => void,
  ): Promise<void> {
    if (!client.data.chatId || !client.data.userId) {
      this.emitUnauth(client, ack);
      return;
    }

    if (
      !this.wsAllow(client, ChatEvents.ReportConcern, {
        limit: 3,
        windowMs: 3_600_000, // 1 hour
      })
    ) {
      ack?.({ ok: false, code: 'RATE_LIMITED' });
      return;
    }

    if (!isObject(raw)) {
      this.emitBadPayload(client, ack);
      return;
    }

    const { chatId, category } = raw as Partial<ReportConcernPayload>;
    const validCategories = ['SPAM', 'THREATENING', 'INAPPROPRIATE', 'OTHER'];

    if (
      typeof chatId !== 'string' ||
      chatId !== client.data.chatId ||
      typeof category !== 'string' ||
      !validCategories.includes(category)
    ) {
      this.emitBadPayload(client, ack);
      return;
    }

    const reportKey = `brnr:reports:${chatId}`;
    const entry = JSON.stringify({
      category,
      reportedAt: new Date().toISOString(),
    });
    await this.redis.rPush(reportKey, entry);
    await this.redis.expire(reportKey, 604800); // 7 days

    this.logger.warn('chat_concern_reported', { chatId, category });

    const ackPayload: ReportAckPayload = { ok: true };
    client.emit(ChatEvents.ReportAck, ackPayload);
    ack?.(ackPayload);
  }
}
