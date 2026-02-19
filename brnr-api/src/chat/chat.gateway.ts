import type { ErrorPayload, MessageEnvelope } from '@brnr/contracts';
import {
  ChatEvents,
  DevicePlatform,
  type KeySharePayloadV1,
  type KeyShareRequestPayloadV1,
  MESSAGE_TTL_SEC,
  MessageBodyType,
} from '@brnr/contracts';
import { ArgumentMetadata, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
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
import { DeviceRepo } from '../devices/repos/device.repo';
import {
  ChatWipedError,
  DeleteForbiddenError,
  MessageStoreService,
} from '../messages/message-store.service';
import { ChatRosterRepo } from '../presence/chat-roster.repo';
import { PresenceRegistry } from '../presence/presence.registry';
import { PushService } from '../push/push.service';
import {
  ClientHelloDto,
  DeleteMessageDto,
  KeyShareDto,
  KeyShareRequestDto,
  SendMessageDto,
} from './dto';

function isDevicePlatform(v: unknown): v is DevicePlatform {
  return v === DevicePlatform.Android || v === DevicePlatform.Ios;
}

type SocketData = {
  userId?: string;
  deviceId?: string;
  chatId?: string;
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
  cors: { origin: '*' },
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
  ) {}

  private wsKey(client: ChatSocket, event: string): string {
    const deviceId = client.data.deviceId;
    const userId = client.data.userId;
    const ip = client.handshake.address;
    // Prefer stable authenticated identity; fall back to socket/ip for hello.
    return `${event}:${deviceId ?? userId ?? client.id}:${ip ?? 'unknown'}`;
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
    this.logger.log('ws_connected', { sid: client.id, nsp: client.nsp.name });
  }

  handleDisconnect(client: ChatSocket): void {
    this.presence.unregisterSocket(client.id);
    this.logger.log('ws_disconnected', {
      sid: client.id,
      nsp: client.nsp.name,
      chatId: client.data.chatId ?? null,
      deviceId: client.data.deviceId ?? null,
    });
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
      client.disconnect(true);
      return;
    }

    let dto: ClientHelloDto;
    try {
      dto = await this.validateDto(raw, ClientHelloDto);
    } catch {
      this.emitBadPayload(client);
      client.disconnect(true);
      return;
    }

    const secretRaw: unknown = this.config.get('JWT_ACCESS_SECRET');
    if (typeof secretRaw !== 'string' || secretRaw.length === 0) {
      this.emitUnauth(client);
      client.disconnect(true);
      return;
    }

    let decodedUnknown: unknown;
    try {
      decodedUnknown = this.jwt.verify(dto.accessToken, { secret: secretRaw });
    } catch {
      this.emitUnauth(client);
      client.disconnect(true);
      return;
    }

    if (!isObject(decodedUnknown)) {
      this.emitUnauth(client);
      client.disconnect(true);
      return;
    }

    const sub: unknown = decodedUnknown.sub;
    if (typeof sub !== 'string') {
      this.emitUnauth(client);
      client.disconnect(true);
      return;
    }

    const userId = sub;

    const deviceUnknown: unknown = await this.devices.getByUserDevice(
      userId,
      dto.deviceId,
    );

    if (
      !isObject(deviceUnknown) ||
      !('platform' in deviceUnknown) ||
      !isDevicePlatform(deviceUnknown.platform)
    ) {
      const payload: ErrorPayload = {
        code: 'DEVICE_NOT_REGISTERED',
        message: 'Device not registered',
      };
      client.emit(ChatEvents.Error, payload);
      client.disconnect(true);
      return;
    }

    const platform = deviceUnknown.platform;

    client.data.userId = userId;
    client.data.deviceId = dto.deviceId;
    client.data.chatId = dto.chatId;

    const room = `chat:${dto.chatId}`;
    await client.join(room);

    // Epic 4: roster + presence
    this.roster.upsert(dto.chatId, {
      userId,
      deviceId: dto.deviceId,
      platform,
      e2eeDeviceBundle: dto.e2eeDeviceBundle,
    });
    this.presence.register({
      socketId: client.id,
      chatId: dto.chatId,
      userId,
      deviceId: dto.deviceId,
    });

    try {
      await this.store.ensureChatNotWiped(dto.chatId);
    } catch (err) {
      if (err instanceof ChatWipedError) {
        this.emitChatWipedError(client);
        client.disconnect(true);
        return;
      }
      throw err;
    }

    const sync = await this.store.sync(dto.chatId, dto.since, 50);

    client.emit(ChatEvents.ServerHello, {
      ok: true,
      device: {
        userId,
        deviceId: dto.deviceId,
        platform,
        e2eeDeviceBundle: dto.e2eeDeviceBundle,
      },
      roster: this.roster.list(dto.chatId),
      sync,
    });

    this.logger.log('ws_hello_ok', {
      userId,
      deviceId: dto.deviceId,
      chatId: dto.chatId,
      platform,
      sinceProvided: Boolean(dto.since),
      syncCount: sync.messages.length,
      tombCount: sync.tombstones.length,
    });
  }

  @SubscribeMessage(ChatEvents.SendMessage)
  async onSendMessage(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    ack?: (x: unknown) => void,
  ): Promise<void> {
    const rawObj = isObject(raw) ? raw : null;
    const providedClientMessageId =
      rawObj && typeof rawObj.clientMessageId === 'string'
        ? rawObj.clientMessageId
        : undefined;

    let dto: SendMessageDto;
    try {
      dto = await this.validateDto(raw, SendMessageDto);
    } catch {
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.userId || !client.data.deviceId || !client.data.chatId) {
      this.emitUnauth(client);
      return;
    }

    if (dto.chatId !== client.data.chatId) {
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
    const body =
      bodyType === MessageBodyType.E2EEv1 ? dto.body : dto.body.trim();
    if (bodyType === MessageBodyType.Plaintext && body.length === 0) {
      this.emitBadPayload(client, ack);
      return;
    }

    const announcedPlaintextLen =
      dto.plaintextLen ??
      (bodyType === MessageBodyType.Plaintext ? body.length : 0);

    const env: MessageEnvelope = {
      messageId,
      chatId: dto.chatId,
      senderDeviceId: client.data.deviceId,
      createdAt: dto.createdAt,
      ttlSec: 0,
      bodyType,
      body,
      plaintextLen: announcedPlaintextLen,
    };

    try {
      await this.store.putMessage(env);
    } catch (err) {
      if (err instanceof ChatWipedError) {
        this.emitChatWipedError(client, ack);
        return;
      }
      throw err;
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

    const offline = this.presence.getOfflineTargets(
      dto.chatId,
      client.data.deviceId,
    );

    if (offline.length > 0) {
      void this.push.wakeUpOfflineTargets(
        { chatId: dto.chatId, messageId },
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
      ttlSec: MESSAGE_TTL_SEC,
    });

    this.logger.log('ws_message_stored_broadcast', {
      chatId: dto.chatId,
      messageId,
      senderDeviceId: client.data.deviceId,
      plaintextLen: announcedPlaintextLen,
      bodyType,
      offlineTargets: offline.length,
    });
  }

  @SubscribeMessage(ChatEvents.PanicWipe)
  async onPanicWipe(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    ack?: (x: unknown) => void,
  ): Promise<void> {
    if (!client.data.chatId || !client.data.deviceId) {
      this.emitUnauth(client);
      ack?.({ ok: false, code: 'UNAUTHENTICATED' });
      return;
    }

    const chatId = client.data.chatId;
    const room = `chat:${chatId}`;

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
    this.logger.log('ws_chat_wiped', {
      chatId,
      requesterDeviceId: client.data.deviceId,
    });
  }

  @SubscribeMessage(ChatEvents.DeleteMessage)
  async onDeleteMessage(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    ack?: (x: unknown) => void,
  ): Promise<void> {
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
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.deviceId || !client.data.chatId) {
      this.emitUnauth(client);
      ack?.({ ok: false, code: 'UNAUTHENTICATED' });
      return;
    }

    if (dto.chatId !== client.data.chatId) {
      ack?.({ ok: false, code: 'BAD_CHAT_CONTEXT' });
      return;
    }

    let tomb: import('@brnr/contracts').DeleteEnvelope;
    try {
      tomb = await this.store.deleteMessage(
        dto.chatId,
        dto.messageId,
        client.data.deviceId,
      );
    } catch (err) {
      if (err instanceof ChatWipedError) {
        this.emitChatWipedError(client, ack);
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
  }

  @SubscribeMessage(ChatEvents.KeyShareRequest)
  async onKeyShareRequest(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    if (
      !this.wsAllow(client, ChatEvents.KeyShareRequest, {
        limit: 120,
        windowMs: 60_000,
      })
    ) {
      return;
    }

    let dto: KeyShareRequestDto;
    try {
      dto = await this.validateDto(raw, KeyShareRequestDto);
    } catch {
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.deviceId || !client.data.chatId) {
      this.emitUnauth(client);
      return;
    }

    if (
      dto.chatId !== client.data.chatId ||
      dto.requesterDeviceId !== client.data.deviceId
    ) {
      this.emitBadPayload(client);
      return;
    }

    const room = `chat:${dto.chatId}`;
    client.to(room).emit(ChatEvents.KeyShareRequest, dto as KeyShareRequestPayloadV1);
  }

  @SubscribeMessage(ChatEvents.KeyShare)
  async onKeyShare(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    if (
      !this.wsAllow(client, ChatEvents.KeyShare, {
        limit: 120,
        windowMs: 60_000,
      })
    ) {
      return;
    }

    let dto: KeyShareDto;
    try {
      dto = await this.validateDto(raw, KeyShareDto);
    } catch {
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.deviceId || !client.data.chatId) {
      this.emitUnauth(client);
      return;
    }

    if (dto.chatId !== client.data.chatId || dto.fromDeviceId !== client.data.deviceId) {
      this.emitBadPayload(client);
      return;
    }

    const room = `chat:${dto.chatId}`;
    this.server.to(room).emit(ChatEvents.KeyShare, dto as KeySharePayloadV1);
  }
}
