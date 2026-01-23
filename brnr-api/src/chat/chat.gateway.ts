import type { MessageEnvelope } from '@brnr/contracts';
import { ChatEvents, DevicePlatform } from '@brnr/contracts';
import { ValidationPipe } from '@nestjs/common';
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
import { MessageStoreService } from '../messages/message-store.service';
import { ChatRosterRepo } from '../presence/chat-roster.repo';
import { PresenceRegistry } from '../presence/presence.registry';
import { PushService } from '../push/push.service';
import { ClientHelloDto, DeleteMessageDto, SendMessageDto } from './dto';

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
      userId: client.data.userId ?? null,
    });
  }

  private emitBadPayload(client: ChatSocket): void {
    client.emit(ChatEvents.Error, {
      code: 'BAD_PAYLOAD',
      message: 'Bad payload',
    });
  }

  private emitUnauth(client: ChatSocket): void {
    client.emit(ChatEvents.Error, {
      code: 'UNAUTHENTICATED',
      message: 'Not authenticated',
    });
  }

  private async validateDto<T>(
    raw: unknown,
    metatype: new () => T,
  ): Promise<T> {
    const validatedUnknown: unknown = (await this.wsValidation.transform(raw, {
      type: 'body',
      metatype,
    })) as unknown;
    return validatedUnknown as T;
  }

  @SubscribeMessage(ChatEvents.ClientHello)
  async onClientHello(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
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

    const decodedUnknown: unknown = this.jwt.verify(dto.accessToken, {
      secret: secretRaw,
    }) as unknown;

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

    const deviceUnknown: unknown = this.devices.getByUserDevice(
      userId,
      dto.deviceId,
    ) as unknown;
    if (
      !isObject(deviceUnknown) ||
      !('platform' in deviceUnknown) ||
      !isDevicePlatform(deviceUnknown.platform)
    ) {
      client.emit(ChatEvents.Error, {
        code: 'DEVICE_NOT_REGISTERED',
        message: 'Device not registered',
      });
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
    });
    this.presence.register({
      socketId: client.id,
      chatId: dto.chatId,
      userId,
      deviceId: dto.deviceId,
    });

    const sync = await this.store.sync(dto.chatId, dto.since, 50);

    client.emit(ChatEvents.ServerHello, {
      ok: true,
      device: {
        userId,
        deviceId: dto.deviceId,
        platform,
      },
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
    // clientMessageId is optional for backward compatibility.
    // We still validate using the existing DTO by injecting a throwaway UUID when absent.
    // IMPORTANT: only echo the clientMessageId back to the sender if it was actually provided.
    const rawObj = isObject(raw) ? raw : null;
    const providedClientMessageId =
      rawObj && typeof rawObj.clientMessageId === 'string'
        ? rawObj.clientMessageId
        : undefined;

    const rawForValidation: unknown =
      rawObj && !providedClientMessageId
        ? { ...rawObj, clientMessageId: randomUUID() }
        : raw;

    let dto: SendMessageDto;
    try {
      dto = await this.validateDto(rawForValidation, SendMessageDto);
    } catch {
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.userId || !client.data.deviceId || !client.data.chatId) {
      this.emitUnauth(client);
      return;
    }

    const messageId = randomUUID();

    const env: MessageEnvelope = {
      messageId,
      chatId: dto.chatId,
      senderDeviceId: client.data.deviceId,
      createdAt: dto.createdAt,
      ttlSec: 0,
      body: dto.body,
    };

    await this.store.putMessage(env);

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

    ack?.({ ok: true, messageId });

    this.logger.log('ws_message_stored_broadcast', {
      chatId: dto.chatId,
      messageId,
      senderDeviceId: client.data.deviceId,
      plaintextLen: dto.plaintextLen,
      offlineTargets: offline.length,
    });
  }

  @SubscribeMessage(ChatEvents.DeleteMessage)
  async onDeleteMessage(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    ack?: (x: unknown) => void,
  ): Promise<void> {
    let dto: DeleteMessageDto;
    try {
      dto = await this.validateDto(raw, DeleteMessageDto);
    } catch {
      this.emitBadPayload(client);
      return;
    }

    if (!client.data.deviceId) {
      this.emitUnauth(client);
      return;
    }

    const tomb = await this.store.deleteMessage(
      dto.chatId,
      dto.messageId,
      client.data.deviceId,
    );

    const room = `chat:${dto.chatId}`;
    this.server.to(room).emit(ChatEvents.MessageDeleted, tomb);

    ack?.({ ok: true });

    this.logger.log('ws_message_deleted', {
      chatId: dto.chatId,
      messageId: dto.messageId,
      requesterDeviceId: client.data.deviceId,
    });
  }
}
