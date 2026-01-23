import type {
  DeleteEnvelope,
  DeleteMessageAck,
  ErrorPayload,
  MessageEnvelope,
  SendMessageAck,
  ServerHelloPayload,
} from '@brnr/contracts';
import {
  BRNR_JWT_TOKEN_TYPE,
  ChatEvents,
  MAX_MESSAGE_LEN,
  MESSAGE_TTL_SEC,
} from '@brnr/contracts';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  Ack,
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { randomUUID } from 'crypto';
import type { DefaultEventsMap, Server, Socket } from 'socket.io';
import { AppLogger } from '../common/logger/logger.service';
import { DeviceRepo } from '../devices/repos/device.repo';
import { MessageStoreService } from '../messages/message-store.service';
import { ClientHelloDto, DeleteMessageDto, SendMessageDto } from './dto';
import { chatRoom } from './room';

type SocketAuthData = Readonly<{
  userId: string;
  deviceId: string;
  chatId: string;
}>;

type ChatSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  SocketAuthData
>;

type AccessJwtPayload = Readonly<{
  sub: string;
  typ: string;
}>;

const isBrnrJwtTokenType = (v: unknown): v is string =>
  typeof v === 'string' &&
  (Object.values(BRNR_JWT_TOKEN_TYPE) as string[]).includes(v);

const safeError = (code: ErrorPayload['code']): ErrorPayload => ({ code });

@WebSocketGateway({
  namespace: '/chat',
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  private server!: Server;

  private readonly wsValidation = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly devices: DeviceRepo,
    private readonly store: MessageStoreService,
    private readonly logger: AppLogger,
  ) {}

  handleConnection(client: ChatSocket) {
    this.logger.log('ws_connected', {
      socketId: client.id,
      nsp: client.nsp.name,
    });
  }

  handleDisconnect(client: ChatSocket) {
    const d = client.data;
    this.logger.log('ws_disconnected', {
      socketId: client.id,
      userId: d?.userId ?? null,
      deviceId: d?.deviceId ?? null,
      chatId: d?.chatId ?? null,
      nsp: client.nsp.name,
    });
  }

  @SubscribeMessage(ChatEvents.ClientHello)
  async onClientHello(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    let dto: ClientHelloDto;
    try {
      dto = (await this.wsValidation.transform(raw, {
        type: 'body',
        metatype: ClientHelloDto,
      })) as ClientHelloDto;
    } catch {
      this.emitErrorAndDisconnect(client, 'BAD_PAYLOAD');
      return;
    }

    const accessSecret = this.config.get<string>('JWT_ACCESS_SECRET', {
      infer: true,
    });

    let decodedUnknown: unknown;
    try {
      decodedUnknown = this.jwt.verify(dto.accessToken, {
        secret: accessSecret,
      });
    } catch {
      this.emitErrorAndDisconnect(client, 'UNAUTHORIZED');
      return;
    }

    const sub = (decodedUnknown as { sub?: unknown }).sub;
    const typ = (decodedUnknown as { typ?: unknown }).typ;

    if (typeof sub !== 'string' || !isBrnrJwtTokenType(typ)) {
      this.emitErrorAndDisconnect(client, 'UNAUTHORIZED');
      return;
    }

    const decoded: AccessJwtPayload = { sub, typ };

    if (decoded.typ !== BRNR_JWT_TOKEN_TYPE.Access) {
      this.emitErrorAndDisconnect(client, 'UNAUTHORIZED');
      return;
    }

    const device = this.devices.getByUserDevice(decoded.sub, dto.deviceId);
    if (!device) {
      this.emitErrorAndDisconnect(client, 'DEVICE_NOT_FOUND');
      return;
    }

    client.data = {
      userId: decoded.sub,
      deviceId: dto.deviceId,
      chatId: dto.chatId,
    };

    const room = chatRoom(dto.chatId);
    await client.join(room);

    this.logger.log('ws_hello_ok', {
      userId: client.data.userId,
      deviceId: client.data.deviceId,
      chatId: client.data.chatId,
      room,
    });

    const hello: ServerHelloPayload = {
      ok: true,
      userId: client.data.userId,
      deviceId: client.data.deviceId,
      chatId: client.data.chatId,
    };
    client.emit(ChatEvents.ServerHello, hello);

    const sync = await this.store.sync(dto.chatId, dto.since, 50);

    for (const m of sync.messages) {
      client.emit(ChatEvents.MessageCreated, m);
    }
    for (const t of sync.tombstones) {
      client.emit(ChatEvents.MessageDeleted, t);
    }

    this.logger.log('ws_sync_sent', {
      userId: client.data.userId,
      deviceId: client.data.deviceId,
      chatId: client.data.chatId,
      messageCount: sync.messages.length,
      tombstoneCount: sync.tombstones.length,
    });
  }

  @SubscribeMessage(ChatEvents.SendMessage)
  async onSendMessage(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    @Ack() ack?: (res: SendMessageAck) => void,
  ): Promise<void> {
    if (
      !client.data?.userId ||
      !client.data?.deviceId ||
      !client.data?.chatId
    ) {
      this.emitErrorAndDisconnect(client, 'UNAUTHORIZED');
      return;
    }

    let dto: SendMessageDto;
    try {
      dto = (await this.wsValidation.transform(raw, {
        type: 'body',
        metatype: SendMessageDto,
      })) as SendMessageDto;
    } catch {
      this.emitError(client, 'BAD_PAYLOAD');
      return;
    }

    if (dto.chatId !== client.data.chatId) {
      this.emitError(client, 'CHAT_MISMATCH');
      return;
    }

    if (dto.plaintextLen > MAX_MESSAGE_LEN) {
      this.emitError(client, 'BAD_PAYLOAD');
      return;
    }

    const envelope: MessageEnvelope = {
      messageId: randomUUID(),
      chatId: dto.chatId,
      senderDeviceId: client.data.deviceId,
      createdAt: dto.createdAt,
      ttlSec: MESSAGE_TTL_SEC,
      body: dto.body,
    };

    await this.store.putMessage(envelope);

    const room = chatRoom(dto.chatId);
    this.server.to(room).emit(ChatEvents.MessageCreated, envelope);

    this.logger.log('ws_message_created', {
      userId: client.data.userId,
      deviceId: client.data.deviceId,
      chatId: client.data.chatId,
      messageId: envelope.messageId,
    });

    ack?.({
      ok: true,
      messageId: envelope.messageId,
      createdAt: envelope.createdAt,
      ttlSec: MESSAGE_TTL_SEC,
    });
  }

  @SubscribeMessage(ChatEvents.DeleteMessage)
  async onDeleteMessage(
    @ConnectedSocket() client: ChatSocket,
    @MessageBody() raw: unknown,
    @Ack() ack?: (res: DeleteMessageAck) => void,
  ): Promise<void> {
    if (
      !client.data?.userId ||
      !client.data?.deviceId ||
      !client.data?.chatId
    ) {
      this.emitErrorAndDisconnect(client, 'UNAUTHORIZED');
      return;
    }

    let dto: DeleteMessageDto;
    try {
      dto = (await this.wsValidation.transform(raw, {
        type: 'body',
        metatype: DeleteMessageDto,
      })) as DeleteMessageDto;
    } catch {
      this.emitError(client, 'BAD_PAYLOAD');
      return;
    }

    if (dto.chatId !== client.data.chatId) {
      this.emitError(client, 'CHAT_MISMATCH');
      return;
    }

    const tombstone: DeleteEnvelope = await this.store.deleteMessage(
      dto.chatId,
      dto.messageId,
      client.data.deviceId,
    );

    const room = chatRoom(dto.chatId);
    this.server.to(room).emit(ChatEvents.MessageDeleted, tombstone);

    this.logger.log('ws_message_deleted', {
      userId: client.data.userId,
      deviceId: client.data.deviceId,
      chatId: client.data.chatId,
      messageId: dto.messageId,
    });

    ack?.({ ok: true, deletedAt: tombstone.deletedAt });
  }

  private emitError(client: ChatSocket, code: ErrorPayload['code']): void {
    client.emit(ChatEvents.Error, safeError(code));
    this.logger.warn('ws_error', { socketId: client.id, code });
  }

  private emitErrorAndDisconnect(
    client: ChatSocket,
    code: ErrorPayload['code'],
  ): void {
    this.emitError(client, code);
    client.disconnect(true);
  }
}
